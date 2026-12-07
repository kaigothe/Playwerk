import { randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { parse, stringify } from 'yaml'
import type { InventorySources } from '@shared/inventory'
import { isHidden, type LiveHostResult } from '@shared/live'
import {
  roleOfTemplate,
  type DiffReply,
  type DiffRequest,
  type EvaluateReply,
  type EvaluateRequest,
  type ValueType,
  type PlayRef,
  type RenderReply,
  type TemplateContext,
  type TemplateProblem,
  type TemplateRequest,
} from '@shared/template'
import { findErrorLine, templateMessage } from '@shared/template-error'
import type { Controller } from '../bridge/controller'
import { HOST_NAME } from '../inventory/edit'
import { runAnsibleWithVaultArgs } from '../inventory/run'
import { insideProject } from '../inventory/sources'
import type { LiveService } from '../live/service'

const NEEDS_VAULT = /no vault secrets found|Decryption failed|vault password/i
const MAX_TEMPLATE_BYTES = 1024 * 1024
const MAX_YAML_FILES = 400
const MAX_YAML_BYTES = 512 * 1024

export class TemplateInputError extends Error {}

/** What a request is made into: the project, the inventory, the template and the variables of the generated play. */
interface Prepared {
  root: string
  source: string
  template: string
  absolute: string
  /** Where the generated files go: the project folder, or the folder of the chosen playbook. */
  dir: string
  vars: Record<string, unknown>
  extra: Record<string, unknown>
  fromRole: string[]
  host: string
  /** Run on this computer, with no inventory of the project (the playground without a server). */
  local?: boolean
}

export interface TemplateDeps {
  getRoot: () => Promise<string | undefined>
  inventory: { sources: () => Promise<InventorySources> }
  live: Pick<LiveService, 'host'>
  controller: () => Promise<Controller>
  locateTool: (tool: string) => Promise<string | undefined>
  toolEnv: () => Promise<Record<string, string>>
  vaultSession: () => Promise<
    { args: string[]; env: Record<string, string>; close: () => Promise<void> } | undefined
  >
}

/** The result `ok: [host] => { "msg": … }` of the generated task, read from the output of ansible-playbook. */
export function parseMessage(stdout: string, host: string): string | undefined {
  const marker = `ok: [${host}] => {`
  const at = stdout.indexOf(marker)
  if (at < 0) return undefined
  const start = at + marker.length - 1
  const end = stdout.indexOf('\n}', start)
  if (end < 0) return undefined
  try {
    const body = JSON.parse(stdout.slice(start, end + 2)) as { msg?: unknown }
    return typeof body.msg === 'string' ? body.msg : undefined
  } catch {
    return undefined
  }
}

/** The value of `msg` in the result of the generated task: any JSON value; `none` when there is no `msg`. */
export function parseValue(
  stdout: string,
  host: string,
): { found: true; value: unknown } | { found: false } {
  const marker = `ok: [${host}] => {`
  const at = stdout.indexOf(marker)
  if (at < 0) return { found: false }
  const start = at + marker.length - 1
  const end = stdout.indexOf('\n}', start)
  const close = end < 0 ? stdout.indexOf('}', start) : end + 1
  if (close < 0) return { found: false }
  try {
    const body = JSON.parse(stdout.slice(start, close + 1)) as Record<string, unknown>
    return { found: true, value: Object.hasOwn(body, 'msg') ? body['msg'] : null }
  } catch {
    return { found: false }
  }
}

const typeOf = (value: unknown): ValueType =>
  value === null || value === undefined
    ? 'none'
    : Array.isArray(value)
      ? 'list'
      : typeof value === 'object'
        ? 'dict'
        : typeof value === 'number'
          ? 'number'
          : typeof value === 'boolean'
            ? 'boolean'
            : 'string'

/** The expression of an input that is one: no tags, or one `{{ … }}` around everything. */
export function expressionOf(input: string): string | undefined {
  const text = input.trim()
  if (text === '') return undefined
  const whole = /^\{\{([\s\S]*)\}\}$/.exec(text)
  const inner = whole ? whole[1]!.trim() : text
  if (/\{\{|\}\}|\{%|%\}|\{#/.test(inner)) return undefined
  return inner === '' ? undefined : inner
}

/** What `--diff` printed for the task: the lines between the task's header and its result. */
export function parseDiff(
  stdout: string,
  templatePath: string,
): { diff: string; changed: boolean } | undefined {
  const lines = stdout.split('\n')
  const header = lines.findIndex((line) => line.startsWith('TASK ['))
  if (header < 0) return undefined
  const result = lines.findIndex(
    (line, index) => index > header && /^(changed|ok|skipping): \[/.test(line),
  )
  if (result < 0) return undefined
  const diff = lines
    .slice(header + 1, result)
    // Ansible shows the temporary file it made of the template; show the template instead.
    .map((line) =>
      line.startsWith('+++ after: ') ? `+++ after: ${templatePath} (rendered)` : line,
    )
    .join('\n')
    .trim()
  return { diff, changed: lines[result]!.startsWith('changed:') }
}

/** The `.yml` and `.yaml` files of the project (not hidden folders), at most `MAX_YAML_FILES`. */
async function yamlFiles(root: string): Promise<string[]> {
  const found: string[] = []
  const queue = ['']
  while (queue.length > 0 && found.length < MAX_YAML_FILES) {
    const dir = queue.shift()!
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const path = dir === '' ? entry.name : `${dir}/${entry.name}`
      if (entry.isDirectory()) queue.push(path)
      else if (/\.ya?ml$/i.test(entry.name) && found.length < MAX_YAML_FILES) found.push(path)
    }
  }
  return found
}

async function readYaml(root: string, path: string): Promise<unknown> {
  try {
    const info = await stat(join(root, path))
    if (!info.isFile() || info.size > MAX_YAML_BYTES) return undefined
    return parse(await readFile(join(root, path), 'utf8'), { logLevel: 'silent' }) as unknown
  } catch {
    return undefined
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every task (also in blocks) of a list of tasks or plays. */
function* tasksIn(value: unknown): Generator<Record<string, unknown>> {
  if (!Array.isArray(value)) return
  for (const entry of value) {
    if (!isRecord(entry)) continue
    yield entry
    for (const key of ['tasks', 'pre_tasks', 'post_tasks', 'handlers', 'block', 'rescue', 'always'])
      yield* tasksIn(entry[key])
  }
}

/**
 * Shows a template as Ansible renders it for one server, and as a difference to the file on the
 * server. Ansible does the work, as everywhere in the app: a small generated play for one host
 * (the project's inventory, the chosen play's `vars` and `vars_files`, the role's defaults for
 * what nothing else defines, the user's own values) with one task. The play never runs a task of
 * the project and never a role; the difference is a check run, which changes nothing.
 */
export class TemplateService {
  constructor(private readonly deps: TemplateDeps) {}

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new TemplateInputError('No project is open.')
    return root
  }

  /** The plays of the project and the targets its tasks give for a template. */
  async context(path: string): Promise<TemplateContext> {
    const root = await this.root()
    const rel = insideProject(root, path)
    if (rel === undefined) throw new TemplateInputError('The template must be inside the project.')
    const name = basename(rel)
    const plays: PlayRef[] = []
    const dests = new Set<string>()
    for (const file of await yamlFiles(root)) {
      const parsed = await readYaml(root, file)
      if (!Array.isArray(parsed)) continue
      for (const entry of parsed) {
        if (isRecord(entry) && 'hosts' in entry && typeof entry['name'] === 'string')
          plays.push({ playbook: file, play: entry['name'] })
      }
      for (const task of tasksIn(parsed)) {
        const args = task['ansible.builtin.template'] ?? task['template']
        const src = isRecord(args) ? args['src'] : undefined
        const dest = isRecord(args) ? args['dest'] : undefined
        if (typeof src === 'string' && typeof dest === 'string' && basename(src) === name)
          dests.add(dest)
      }
    }
    return { plays, dests: [...dests].sort() }
  }

  async render(request: TemplateRequest): Promise<RenderReply> {
    const started = Date.now()
    const prepared = await this.prepare(request)
    if ('status' in prepared) return prepared
    const task = {
      name: 'playwerk-render',
      'ansible.builtin.debug': {
        msg: "{{ lookup('ansible.builtin.template', playwerk_template_path) }}",
      },
    }
    const run = await this.run(prepared, task, [])
    if ('status' in run) return run
    const text = parseMessage(run.stdout, request.host)
    if (text !== undefined)
      return { status: 'ok', text, fromRole: prepared.fromRole, ms: Date.now() - started }
    return this.failure(run.stdout, run.stderr, prepared.template)
  }

  /**
   * Evaluates what the user typed: an expression (`[3, 1, 2] | sort`, with or without the braces)
   * gives a value with its type, a template with text around its tags gives the rendered text.
   * With a server the values of its inventory are there; without one only the user's own values.
   */
  async evaluate(request: EvaluateRequest): Promise<EvaluateReply> {
    const started = Date.now()
    if (request.input.length > 20_000) throw new TemplateInputError('The input is too long.')
    if (request.input.trim() === '') return { status: 'error', message: 'Nothing to evaluate.' }
    if (request.host && !HOST_NAME.test(request.host))
      throw new TemplateInputError('That is not a host name.')

    let extra: Record<string, unknown> = {}
    if (request.extraVars !== undefined && request.extraVars.trim() !== '') {
      try {
        const parsed = parse(request.extraVars) as unknown
        if (!isRecord(parsed))
          return { status: 'invalid-extra', message: 'Not a mapping (name: value).' }
        extra = parsed
      } catch (error) {
        return {
          status: 'invalid-extra',
          message: error instanceof Error ? error.message.split('\n')[0]! : String(error),
        }
      }
    }

    let root: string
    let source: string
    let host: string
    let temporary: string | undefined
    if (request.host) {
      root = await this.root()
      const sources = await this.deps.inventory.sources()
      const chosen = request.source ?? sources.preferred ?? sources.sources[0]
      if (chosen === undefined) return { status: 'no-inventory' }
      const inside = insideProject(root, chosen)
      if (inside === undefined)
        throw new TemplateInputError('The inventory must be inside the project.')
      source = inside
      host = request.host
    } else {
      temporary = await mkdtemp(join(tmpdir(), 'playwerk-jinja-'))
      root = temporary
      source = 'localhost,'
      host = 'localhost'
    }

    const expression = expressionOf(request.input)
    const id = randomBytes(4).toString('hex')
    const templateFile = `.playwerk-playground-${id}.j2`
    try {
      const vars: Record<string, unknown> = {}
      let task: Record<string, unknown>
      if (expression !== undefined) {
        task = {
          name: 'playwerk-evaluate',
          'ansible.builtin.debug': { msg: `{{ ${expression} }}` },
        }
      } else {
        await writeFile(join(root, templateFile), request.input, { mode: 0o600 })
        vars['playwerk_template_path'] = join(root, templateFile)
        task = {
          name: 'playwerk-evaluate',
          'ansible.builtin.debug': {
            msg: "{{ lookup('ansible.builtin.template', playwerk_template_path) }}",
          },
        }
      }
      const prepared: Prepared = {
        root,
        source,
        template: request.input,
        absolute: '',
        dir: '',
        vars,
        extra,
        fromRole: [],
        host,
        ...(temporary !== undefined && { local: true }),
      }
      const run = await this.run(prepared, task, [])
      if ('status' in run) return run
      const parsed = parseValue(run.stdout, host)
      if (parsed.found) {
        const type = expression === undefined ? 'text' : typeOf(parsed.value)
        const text =
          typeof parsed.value === 'string'
            ? parsed.value
            : type === 'none'
              ? 'None'
              : JSON.stringify(parsed.value, null, 2)
        return { status: 'ok', type, value: parsed.value, text, ms: Date.now() - started }
      }
      return this.failure(run.stdout, run.stderr, expression === undefined ? request.input : '')
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true })
      else await rm(join(root, templateFile), { force: true })
    }
  }

  async diff(request: DiffRequest): Promise<DiffReply> {
    if (request.dest.trim() === '' || /[\r\n\0]/.test(request.dest) || request.dest.length > 1024)
      throw new TemplateInputError('That is not a path on the server.')
    const prepared = await this.prepare(request)
    if ('status' in prepared) return prepared
    const task = {
      name: 'playwerk-diff',
      'ansible.builtin.template': { src: '{{ playwerk_template_path }}', dest: request.dest },
      // Twice safe: the play is run with --check, and the task says so itself.
      check_mode: true,
      diff: true,
    }
    const run = await this.run(prepared, task, ['--check', '--diff'])
    if ('status' in run) return run
    const result = parseDiff(run.stdout, request.path)
    if (result && !/^(fatal|failed): \[/m.test(run.stdout)) return { status: 'ok', ...result }
    return this.failure(run.stdout, run.stderr, prepared.template)
  }

  /* ---------- the generated play ---------- */

  private async prepare(request: TemplateRequest): Promise<Prepared | TemplateProblem> {
    if (!HOST_NAME.test(request.host)) throw new TemplateInputError('That is not a host name.')
    const root = await this.root()
    const rel = insideProject(root, request.path)
    if (rel === undefined) throw new TemplateInputError('The template must be inside the project.')
    const absolute = join(root, rel)
    const info = await stat(absolute).catch(() => undefined)
    if (!info?.isFile() || info.size > MAX_TEMPLATE_BYTES) return { status: 'not-found' }
    const template = await readFile(absolute, 'utf8')

    let extra: Record<string, unknown> = {}
    if (request.extraVars !== undefined && request.extraVars.trim() !== '') {
      try {
        const parsed = parse(request.extraVars) as unknown
        if (!isRecord(parsed))
          return { status: 'invalid-extra', message: 'Not a mapping (name: value).' }
        extra = parsed
      } catch (error) {
        return {
          status: 'invalid-extra',
          message: error instanceof Error ? error.message.split('\n')[0]! : String(error),
        }
      }
    }

    const sources = await this.deps.inventory.sources()
    const chosen = request.source ?? sources.preferred ?? sources.sources[0]
    if (chosen === undefined) return { status: 'no-inventory' }
    const source = insideProject(root, chosen)
    if (source === undefined)
      throw new TemplateInputError('The inventory must be inside the project.')

    // What Ansible knows of the host and the play, and the role of the template: the role's own
    // defaults only fill in what nothing else defines (they are the weakest values in Ansible).
    const vars: Record<string, unknown> = {}
    const fromRole: string[] = []
    const roleDir = roleOfTemplate(rel)
    if (request.play || roleDir) {
      const live: LiveHostResult = await this.deps.live.host(request.host, source, request.play)
      if (live.status !== 'ok')
        return live.status === 'failed' ? { status: 'failed', message: live.message } : live
      const known = new Set([
        ...Object.keys(live.live.vars),
        ...Object.keys(live.live.playVars),
        ...Object.keys(extra),
      ])
      if (roleDir) {
        for (const [name, value] of await this.roleValues(root, roleDir, 'defaults')) {
          if (known.has(name)) continue
          vars[name] = value
          fromRole.push(name)
        }
        // The role's own `vars` win over the inventory.
        for (const [name, value] of await this.roleValues(root, roleDir, 'vars')) {
          if (Object.hasOwn(live.live.playVars, name) || Object.hasOwn(extra, name)) continue
          vars[name] = value
          if (!fromRole.includes(name)) fromRole.push(name)
        }
      }
      for (const [name, value] of Object.entries(live.live.playVars))
        if (!isHidden(value)) vars[name] = value
    }
    vars['playwerk_template_path'] = absolute
    // Next to the playbook, Ansible reads that folder's `group_vars` and `host_vars` too.
    const dir = request.play
      ? insideProject(root, request.play.playbook)
        ? dirname(request.play.playbook)
        : ''
      : ''
    return { root, source, template, absolute, dir, vars, extra, fromRole, host: request.host }
  }

  /** The values of `defaults/main.yml` or `vars/main.yml` (or the files in `main/`) of a role. */
  private async roleValues(
    root: string,
    roleDir: string,
    kind: 'defaults' | 'vars',
  ): Promise<Array<[string, unknown]>> {
    const files = [`${roleDir}/${kind}/main.yml`, `${roleDir}/${kind}/main.yaml`]
    const folder = await readdir(join(root, roleDir, kind, 'main')).catch(() => [])
    for (const name of folder.sort())
      if (/\.ya?ml$/i.test(name)) files.push(`${roleDir}/${kind}/main/${name}`)
    const values: Array<[string, unknown]> = []
    for (const file of files) {
      const parsed = await readYaml(root, file)
      if (isRecord(parsed)) values.push(...Object.entries(parsed))
    }
    return values
  }

  private async run(
    prepared: Prepared,
    task: Record<string, unknown>,
    flags: string[],
  ): Promise<{ stdout: string; stderr: string } | TemplateProblem> {
    const tool = await this.deps.locateTool('ansible-playbook')
    if (!tool) return { status: 'no-ansible' }
    const controller = await this.deps.controller()
    const env = await this.deps.toolEnv()
    const id = randomBytes(4).toString('hex')
    const helper = join(prepared.dir, `.playwerk-template-${id}.yml`)
    const extraFile = join(prepared.dir, `.playwerk-template-${id}.json`)
    const play = { hosts: prepared.host, gather_facts: false, vars: prepared.vars, tasks: [task] }
    await writeFile(join(prepared.root, helper), stringify([play]), { mode: 0o600 })
    // The user's own values may hold secrets: a file that only the user can read, not an argument.
    await writeFile(join(prepared.root, extraFile), JSON.stringify(prepared.extra), { mode: 0o600 })
    try {
      const result = await runAnsibleWithVaultArgs(this.deps.vaultSession, (extra) =>
        controller.run(
          tool,
          [
            '-i',
            prepared.source,
            ...(prepared.local ? ['-c', 'local'] : []),
            ...extra.args,
            ...flags,
            '-e',
            `@${extraFile}`,
            helper,
          ],
          {
            cwd: prepared.root,
            env: {
              ...env,
              ...extra.env,
              ANSIBLE_NOCOLOR: '1',
              ANSIBLE_FORCE_COLOR: '0',
              ANSIBLE_CALLBACK_RESULT_FORMAT: 'json',
            },
            timeoutMs: 120_000,
            maxCapturedBytes: 20 * 1024 * 1024,
          },
        ),
      )
      if (NEEDS_VAULT.test(`${result.stderr}\n${result.stdout}`)) return { status: 'vault-locked' }
      return { stdout: result.stdout, stderr: result.stderr }
    } finally {
      await rm(join(prepared.root, helper), { force: true })
      await rm(join(prepared.root, extraFile), { force: true })
    }
  }

  /** A run that gave no result: a mistake in the template (with its line), or something else. */
  private failure(
    stdout: string,
    stderr: string,
    template: string,
  ): { status: 'error'; message: string; line?: number } | { status: 'failed'; message: string } {
    const message = templateMessage(`${stdout}\n${stderr}`)
    if (message === undefined) {
      const tail = (stderr || stdout).trim().split('\n').slice(-3).join('\n')
      return { status: 'failed', message: tail.slice(0, 500) || 'ansible-playbook failed.' }
    }
    const line = findErrorLine(template, message)
    return { status: 'error', message, ...(line !== undefined && { line }) }
  }
}
