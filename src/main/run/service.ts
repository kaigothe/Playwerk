import { join } from 'node:path'
import type { AnsibleEvent } from '@shared/bridge/events'
import type { RunKind } from '@shared/history'
import type { RunEvent, RunOptions, TagsResult } from '@shared/run'
import type { Controller } from '../bridge/controller'
import { runAnsible } from '../bridge/ansible-runner'
import { insideProject } from '../inventory/sources'
import { runAnsibleWithVaultArgs } from '../inventory/run'
import { runAnsibleWithVault } from '../vault/run'
import type { VaultService } from '../vault/service'
import { createHash } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import type { HostsResult, ProjectFingerprint } from '@shared/run'
import type { GitCommitInfo } from '../git/commit'
import type { RunRecorder } from '../history/service'
import { buildRunArgs, parseListHosts, parseTags, RunInputError } from './args'

export { RunInputError }

/** What ends up in the window of a module's result: big results (file contents, command output) are cut. */
const MAX_RESULT_BYTES = 50_000

export function shrinkEvent(event: AnsibleEvent): AnsibleEvent {
  if (event.type !== 'host-result') return event
  const size = JSON.stringify(event.result).length
  if (size <= MAX_RESULT_BYTES) return event
  return { ...event, result: { truncated: true, bytes: size, msg: event.msg } }
}

export interface RunDeps {
  getRoot: () => Promise<string | undefined>
  /** The inventory to use when the options name none. */
  defaultInventory: () => Promise<string | undefined>
  controller: () => Promise<Controller>
  locateTool: (tool: string) => Promise<string | undefined>
  toolEnv: () => Promise<Record<string, string>>
  vault: Pick<VaultService, 'session'>
  callbackPluginsDir: string
  /** Starts the record of a run in the history; without it nothing is kept. */
  history?: (
    options: RunOptions,
    startedAt: number,
    git: GitCommitInfo | undefined,
    kind: RunKind,
  ) => Promise<RunRecorder | undefined>
  /** The commit the project is at. */
  gitCommit?: (root: string) => Promise<GitCommitInfo | undefined>
  /** After a run's record is complete (the history is cleaned up here). */
  recorded?: () => void
  /** Tells the user a run has ended while the window is in the background. */
  notify?: (summary: { title: string; body: string }) => void
}

/** Runs one playbook at a time and reports it as events. */
export class RunService {
  private running = false

  constructor(private readonly deps: RunDeps) {}

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new RunInputError('No project is open.')
    return root
  }

  async start(
    options: RunOptions,
    send: (event: RunEvent) => void,
    signal?: AbortSignal,
    kind: RunKind = 'run',
  ): Promise<void> {
    const root = await this.root()
    const playbook = insideProject(root, options.playbook)
    if (playbook === undefined) throw new RunInputError('The playbook must be inside the project.')
    let source: string | undefined
    if (options.source) {
      source = insideProject(root, options.source)
      if (source === undefined) throw new RunInputError('The inventory must be inside the project.')
    } else {
      source = await this.deps.defaultInventory()
    }
    const args = buildRunArgs(options, playbook, source)

    if (this.running) {
      send({ type: 'error', reason: 'busy', message: 'A run is already in progress.' })
      return
    }
    const tool = await this.deps.locateTool('ansible-playbook')
    if (!tool) {
      send({
        type: 'error',
        reason: 'ansible-not-found',
        message: 'ansible-playbook was not found.',
      })
      return
    }

    this.running = true
    const startedAt = Date.now()
    let recorder: RunRecorder | undefined
    try {
      // The record must never keep a run from starting: a problem with the database is logged, not fatal.
      recorder = await this.deps.history?.(
        options,
        startedAt,
        await this.deps.gitCommit?.(root).catch(() => undefined),
        kind,
      )
    } catch {
      recorder = undefined
    }
    const emit = (event: RunEvent) => {
      try {
        recorder?.add(event)
      } catch {
        recorder = undefined
      }
      send(event)
    }
    emit({ type: 'started', startedAt })
    const controller = await this.deps.controller()
    try {
      const result = await runAnsibleWithVault(
        this.deps.vault,
        controller,
        {
          tool: 'ansible-playbook',
          executable: tool,
          args,
          cwd: root,
          callbackPluginsDir: await controller.toControllerPath(join(this.deps.callbackPluginsDir)),
          ...(signal && { signal }),
          onEvent: (event) => emit({ type: 'ansible', event: shrinkEvent(event) }),
          onRawLine: (line, stream) => emit({ type: 'raw', line, stream }),
        },
        await this.deps.toolEnv(),
      )
      const durationMs = Date.now() - startedAt
      emit({
        type: 'finished',
        exitCode: result.exitCode,
        aborted: result.aborted,
        timedOut: result.timedOut,
        durationMs,
      })
      // A drift check in the background tells about drift itself, not about every check.
      if (!result.aborted && kind === 'run') {
        const ok = result.exitCode === 0
        this.deps.notify?.({
          title: ok ? 'Playwerk: run finished' : 'Playwerk: run failed',
          body: `${options.playbook} (${options.mode === 'check' ? 'check' : 'run'}), ${Math.round(durationMs / 1000)} s`,
        })
      }
    } finally {
      this.running = false
      this.deps.recorded?.()
    }
  }

  /** The hosts a run with these options would touch, without running anything. */
  async listHosts(options: RunOptions): Promise<HostsResult> {
    const root = await this.root()
    const playbook = insideProject(root, options.playbook)
    if (playbook === undefined) throw new RunInputError('The playbook must be inside the project.')
    const source = options.source
      ? insideProject(root, options.source)
      : await this.deps.defaultInventory()
    if (options.source && source === undefined)
      throw new RunInputError('The inventory must be inside the project.')
    // The same arguments as the run, so that limit and tags count; `--list-hosts` runs nothing.
    const args = buildRunArgs(
      { ...options, mode: 'run', diff: false, become: false, extraVars: options.extraVars },
      playbook,
      source,
    )
    const tool = await this.deps.locateTool('ansible-playbook')
    if (!tool) return { status: 'missing-tool' }

    const controller = await this.deps.controller()
    const cut = args.indexOf('--')
    // The listing is plain text, not events: it is read from the output, not through the callback plugin.
    const result = await runAnsibleWithVaultArgs(
      () => this.deps.vault.session(),
      async (extra) =>
        controller.run(
          tool,
          [...extra.args, ...args.slice(0, cut), '--list-hosts', ...args.slice(cut)],
          {
            cwd: root,
            env: { ...(await this.deps.toolEnv()), ...extra.env, ANSIBLE_NOCOLOR: '1' },
            timeoutMs: 60_000,
          },
        ),
    )
    if (result.exitCode !== 0) {
      return {
        status: 'failed',
        message: (result.stderr || result.stdout)
          .trim()
          .split('\n')
          .slice(-3)
          .join('\n')
          .slice(0, 500),
      }
    }
    return { status: 'ok', hosts: parseListHosts(result.stdout) }
  }

  /** A fingerprint of the project's files, to see whether anything changed since a check. */
  async fingerprint(): Promise<ProjectFingerprint> {
    const root = await this.root()
    const hash = createHash('sha256')
    let count = 0
    let incomplete = false
    const skip = new Set(['.git', 'node_modules', '.venv', '__pycache__'])
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > 8 || incomplete) return
      const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (skip.has(entry.name)) continue
        const rel = dir === '' ? entry.name : `${dir}/${entry.name}`
        if (entry.isDirectory()) await walk(rel, depth + 1)
        else if (entry.isFile()) {
          if (++count > 5000) {
            incomplete = true
            return
          }
          const info = await stat(join(root, rel)).catch(() => undefined)
          if (info) hash.update(`${rel}\0${info.mtimeMs}\0${info.size}\n`)
        }
      }
    }
    await walk('', 0)
    return { value: hash.digest('hex').slice(0, 32), incomplete }
  }

  /** The tags a playbook uses, from `ansible-playbook --list-tags`. */
  async listTags(playbook: string, source: string | undefined): Promise<TagsResult> {
    const root = await this.root()
    const rel = insideProject(root, playbook)
    if (rel === undefined) throw new RunInputError('The playbook must be inside the project.')
    const inventory = source ? insideProject(root, source) : await this.deps.defaultInventory()
    if (source && inventory === undefined)
      throw new RunInputError('The inventory must be inside the project.')
    const tool = await this.deps.locateTool('ansible-playbook')
    if (!tool) return { status: 'missing-tool' }

    const controller = await this.deps.controller()
    const result = await controller.run(
      tool,
      ['--list-tags', ...(inventory ? ['-i', inventory] : []), '--', rel],
      { cwd: root, env: await this.deps.toolEnv(), timeoutMs: 60_000 },
    )
    if (result.exitCode !== 0) {
      return {
        status: 'failed',
        message: (result.stderr || result.stdout)
          .trim()
          .split('\n')
          .slice(-3)
          .join('\n')
          .slice(0, 500),
      }
    }
    return { status: 'ok', tags: parseTags(result.stdout) }
  }
}

export { runAnsible }
