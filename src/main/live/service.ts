import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  isHidden,
  isMagicVariable,
  isSecretValue,
  REDACTED,
  type HiddenValue,
  type LiveRevealResult,
  type LiveFactsResult,
  type LiveHostResult,
  type FactsData,
} from '@shared/live'
import type { Controller } from '../bridge/controller'
import { HOST_NAME } from '../inventory/edit'
import type { InventoryService } from '../inventory/service'
import { insideProject } from '../inventory/sources'
import { runAnsibleWithVaultArgs } from '../inventory/run'

const NEEDS_VAULT = /no vault secrets found|Decryption failed|vault password/i

export interface LiveDeps {
  getRoot: () => Promise<string | undefined>
  inventory: Pick<InventoryService, 'sources'>
  controller: () => Promise<Controller>
  locateTool: (tool: string) => Promise<string | undefined>
  toolEnv: () => Promise<Record<string, string>>
  vaultSession: () => Promise<
    { args: string[]; env: Record<string, string>; close: () => Promise<void> } | undefined
  >
  /** Where cached facts are kept (the app's data folder). */
  cacheDir: () => string
  now?: () => Date
  /**
   * What the files say: the variable names the project's files explain, and whether files are
   * encrypted as a whole (their variables are then unknown, and older Ansible prints their values in the clear).
   */
  knownNames?: () => Promise<{ names: Set<string>; encryptedFiles: number }>
  /**
   * The variables of the encrypted files that apply to a host, read in memory with the vault
   * unlocked (Ansible 2.22 and later reports them as `$REDACTED$`). Undefined when not available.
   */
  vaultFileVars?: (host: string, source: string) => Promise<Record<string, unknown> | undefined>
  /** Arguments of the `setup` module (tests narrow the subset: a full run takes half a minute on macOS). */
  setupArgs?: string
}

export class LiveInputError extends Error {}

/** The JSON object that starts at the first `{` of `text`, or undefined. */
export function jsonFrom(text: string, from = 0): unknown {
  // The JSON object starts at a line that is just `{`; text before it (a warning that holds a
  // brace) must not be taken for it. Fall back to the first brace.
  const lineStart = text.slice(from).search(/^\{\s*$/m)
  const start = lineStart >= 0 ? from + lineStart : text.indexOf('{', from)
  if (start < 0) return undefined
  try {
    return JSON.parse(text.slice(start)) as unknown
  } catch {
    return undefined
  }
}

/** The facts from `ansible <host> -m setup` output: `host | SUCCESS => { … }`. */
export function parseSetupOutput(stdout: string): Record<string, unknown> | undefined {
  const at = stdout.indexOf('=> {')
  if (at < 0) return undefined
  const body = jsonFrom(stdout, at) as { ansible_facts?: Record<string, unknown> } | undefined
  return body?.ansible_facts
}

/**
 * The variables of the host from the output of the generated play. The default callback prints the
 * `debug` result as `ok: [host] => { … }`, with the closing brace at the start of a line. (The
 * `json` callback is not used: newer ansible-core no longer ships it.)
 */
export function parsePlayDump(stdout: string, host: string): Record<string, unknown> | undefined {
  const marker = `ok: [${host}] => {`
  const at = stdout.indexOf(marker)
  if (at < 0) return undefined
  const start = at + marker.length - 1
  const end = stdout.indexOf('\n}', start)
  if (end < 0) return undefined
  try {
    const body = JSON.parse(stdout.slice(start, end + 2)) as { vars?: Record<string, unknown> }
    return body.vars
  } catch {
    return undefined
  }
}

/**
 * What Ansible says, asked on demand: the variables of a host, the facts of a host. Nothing here
 * runs a task of the project. The variables of a play come from a small generated playbook that
 * has only the play's `vars` and `vars_files` and one `debug`.
 */
export class LiveService {
  /** Values held back from the window, by host and name, until the user asks for one. */
  private readonly hidden = new Map<string, unknown>()

  constructor(private readonly deps: LiveDeps) {}

  /** The value of a held-back variable, as text; the window asks for it by name. */
  reveal(host: string, name: string): LiveRevealResult {
    const key = `${host}\n${name}`
    if (!this.hidden.has(key)) return { status: 'gone' }
    const value = this.hidden.get(key)
    return { status: 'ok', text: typeof value === 'string' ? value : JSON.stringify(value) }
  }

  /**
   * Holds back what no file explains when a file is encrypted: that value may come from it, and
   * Ansible before 2.22 prints such values in the clear.
   */
  private async holdBack(
    host: string,
    source: string,
    vars: Record<string, unknown>,
  ): Promise<void> {
    for (const key of [...this.hidden.keys()])
      if (key.startsWith(`${host}\n`)) this.hidden.delete(key)
    // Ansible hides the values of encrypted files itself; the files are read here so that the
    // user can look at one on request.
    const fromFiles = await this.deps.vaultFileVars?.(host, source).catch(() => undefined)
    if (fromFiles) {
      for (const [name, value] of Object.entries(vars)) {
        if (value !== REDACTED || !Object.hasOwn(fromFiles, name)) continue
        this.hidden.set(`${host}\n${name}`, fromFiles[name])
        vars[name] = { __playwerk_hidden: true } satisfies HiddenValue
      }
    }
    const known = await this.deps.knownNames?.()
    if (!known || known.encryptedFiles === 0) return
    for (const [name, value] of Object.entries(vars)) {
      if (known.names.has(name) || isMagicVariable(name) || isSecretValue(value)) continue
      this.hidden.set(`${host}\n${name}`, value)
      vars[name] = { __playwerk_hidden: true } satisfies HiddenValue
    }
  }

  /**
   * What `ansible-inventory --host` says about how to reach a host (`ansible_host`, `ansible_user`,
   * `ansible_port`, key file, common args, password), with held-back values resolved: this is for
   * the SSH layer in the main process and never goes to the window.
   */
  async connectionVars(
    host: string,
    source?: string,
  ): Promise<
    { status: 'ok'; vars: Record<string, unknown> } | Exclude<LiveHostResult, { status: 'ok' }>
  > {
    const result = await this.host(host, source)
    if (result.status !== 'ok') return result
    const wanted = [
      'ansible_host',
      'ansible_user',
      'ansible_port',
      'ansible_ssh_private_key_file',
      'ansible_ssh_common_args',
      'ansible_password',
      'ansible_ssh_pass',
    ]
    const vars: Record<string, unknown> = {}
    for (const name of wanted) {
      if (!Object.hasOwn(result.live.vars, name)) continue
      const value = result.live.vars[name]
      if (isHidden(value)) {
        const held = this.hidden.get(`${host}\n${name}`)
        if (held !== undefined) vars[name] = held
      } else if (!isSecretValue(value)) vars[name] = value
    }
    return { status: 'ok', vars }
  }

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new LiveInputError('No project is open.')
    return root
  }

  private async source(root: string, wanted: string | undefined): Promise<string | undefined> {
    const sources = await this.deps.inventory.sources()
    const chosen = wanted ?? sources.preferred ?? sources.sources[0]
    if (chosen === undefined) return undefined
    const rel = insideProject(root, chosen)
    if (rel === undefined) throw new LiveInputError('The inventory must be inside the project.')
    return rel
  }

  private checkHost(host: string): void {
    if (!HOST_NAME.test(host)) throw new LiveInputError('That is not a host name.')
  }

  async host(
    host: string,
    sourceWanted?: string,
    play?: { playbook: string; play: string },
  ): Promise<LiveHostResult> {
    this.checkHost(host)
    const root = await this.root()
    const source = await this.source(root, sourceWanted)
    if (source === undefined) return { status: 'no-inventory' }
    const tool = await this.deps.locateTool('ansible-inventory')
    if (!tool) return { status: 'no-ansible' }
    const controller = await this.deps.controller()
    const env = await this.deps.toolEnv()

    const result = await runAnsibleWithVaultArgs(this.deps.vaultSession, (extra) =>
      controller.run(tool, ['-i', source, '--host', host, ...extra.args], {
        cwd: root,
        env: { ...env, ...extra.env },
        timeoutMs: 60_000,
        maxCapturedBytes: 20 * 1024 * 1024,
      }),
    )
    if (NEEDS_VAULT.test(`${result.stderr}\n${result.stdout}`)) return { status: 'vault-locked' }
    const vars =
      result.exitCode === 0 ? (jsonFrom(result.stdout) as Record<string, unknown>) : undefined
    if (!vars) return { status: 'failed', message: firstLines(result.stderr || result.stdout) }

    await this.holdBack(host, source, vars)
    let playVars: Record<string, unknown> = {}
    if (play) {
      const playResult = await this.playVars(root, source, host, play, env)
      if (playResult.status !== 'ok') return playResult
      playVars = playResult.vars
    }
    return {
      status: 'ok',
      live: { vars, playVars },
      loadedAt: (this.deps.now?.() ?? new Date()).toISOString(),
    }
  }

  /**
   * Runs a play with only its `vars` and `vars_files` and reads back the variables. The file lives
   * next to the playbook (Ansible reads `group_vars` and `host_vars` from there) for the length of
   * the run and is removed after it.
   */
  private async playVars(
    root: string,
    source: string,
    host: string,
    play: { playbook: string; play: string },
    env: Record<string, string>,
  ): Promise<
    | { status: 'ok'; vars: Record<string, unknown> }
    | { status: 'failed'; message: string }
    | { status: 'vault-locked' }
    | { status: 'no-ansible' }
  > {
    const playbookRel = insideProject(root, play.playbook)
    if (playbookRel === undefined)
      throw new LiveInputError('The playbook must be inside the project.')
    const tool = await this.deps.locateTool('ansible-playbook')
    if (!tool) return { status: 'no-ansible' }

    const text = await readFile(join(root, playbookRel), 'utf8').catch(() => undefined)
    const plays = text === undefined ? undefined : (parse(text) as unknown)
    const found = Array.isArray(plays)
      ? (plays as Array<Record<string, unknown>>).find((entry) => entry?.['name'] === play.play)
      : undefined
    if (!found) return { status: 'failed', message: `Play "${play.play}" not found.` }

    const helper: Record<string, unknown> = {
      hosts: host,
      gather_facts: false,
      tasks: [{ name: 'playwerk-dump', 'ansible.builtin.debug': { var: 'vars' } }],
    }
    if (found['vars'] !== undefined) helper['vars'] = found['vars']
    if (found['vars_files'] !== undefined) helper['vars_files'] = found['vars_files']

    const helperRel = join(
      dirname(playbookRel),
      `.playwerk-live-${randomBytes(4).toString('hex')}.yml`,
    )
    await writeFile(join(root, helperRel), stringify([helper]), { mode: 0o600 })
    const controller = await this.deps.controller()
    try {
      const result = await runAnsibleWithVaultArgs(this.deps.vaultSession, (extra) =>
        controller.run(tool, ['-i', source, ...extra.args, helperRel], {
          cwd: root,
          env: {
            ...env,
            ...extra.env,
            ANSIBLE_NOCOLOR: '1',
            ANSIBLE_FORCE_COLOR: '0',
          },
          timeoutMs: 120_000,
          maxCapturedBytes: 20 * 1024 * 1024,
        }),
      )
      if (NEEDS_VAULT.test(`${result.stderr}\n${result.stdout}`)) return { status: 'vault-locked' }
      const vars = parsePlayDump(result.stdout, host)
      if (!vars) return { status: 'failed', message: firstLines(result.stderr || result.stdout) }
      const own: Record<string, unknown> = {}
      for (const [name, value] of Object.entries(vars)) {
        if (!isMagicVariable(name)) own[name] = value
      }
      return { status: 'ok', vars: own }
    } finally {
      await rm(join(root, helperRel), { force: true })
    }
  }

  private cacheFile(root: string, host: string): string {
    const key = Buffer.from(`${root}\n${host}`).toString('base64url').slice(0, 120)
    return join(this.deps.cacheDir(), 'facts', `${key}.json`)
  }

  async facts(host: string, sourceWanted?: string, refresh = false): Promise<LiveFactsResult> {
    this.checkHost(host)
    const root = await this.root()
    const file = this.cacheFile(root, host)
    if (!refresh) {
      const cached = await readFile(file, 'utf8')
        .then((raw) => JSON.parse(raw) as FactsData)
        .catch(() => undefined)
      if (cached && typeof cached.collectedAt === 'string')
        return { status: 'ok', ...cached, cached: true }
    }
    const source = await this.source(root, sourceWanted)
    if (source === undefined) return { status: 'no-inventory' }
    const tool = await this.deps.locateTool('ansible')
    if (!tool) return { status: 'no-ansible' }
    const controller = await this.deps.controller()
    const env = await this.deps.toolEnv()
    const result = await runAnsibleWithVaultArgs(this.deps.vaultSession, (extra) =>
      controller.run(
        tool,
        [
          '-i',
          source,
          host,
          '-m',
          'ansible.builtin.setup',
          ...(this.deps.setupArgs ? ['-a', this.deps.setupArgs] : []),
          ...extra.args,
        ],
        {
          cwd: root,
          env: { ...env, ...extra.env, ANSIBLE_NOCOLOR: '1' },
          timeoutMs: 120_000,
          maxCapturedBytes: 20 * 1024 * 1024,
        },
      ),
    )
    if (NEEDS_VAULT.test(`${result.stderr}\n${result.stdout}`)) return { status: 'vault-locked' }
    // A host that failed still prints `ansible_facts` (just the interpreter it looked for): only a
    // successful answer holds facts.
    const succeeded = result.exitCode === 0 && /\|\s*SUCCESS\s*=>/.test(result.stdout)
    const facts = succeeded ? parseSetupOutput(result.stdout) : undefined
    if (!facts) {
      const message = firstLines(result.stdout || result.stderr)
      return /UNREACHABLE/.test(result.stdout)
        ? { status: 'unreachable', message }
        : { status: 'failed', message }
    }
    const data: FactsData = {
      facts,
      collectedAt: (this.deps.now?.() ?? new Date()).toISOString(),
      cached: false,
    }
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(data), { mode: 0o600 })
    return { status: 'ok', ...data }
  }
}

function firstLines(text: string): string {
  return (
    text
      .split('\n')
      .filter(
        (line) =>
          line.trim() !== '' && !/CryptographyDeprecationWarning|^\s+from cryptography/.test(line),
      )
      .slice(0, 6)
      .join('\n')
      .slice(0, 1000) || 'Ansible gave no answer.'
  )
}
