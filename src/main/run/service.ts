import { join } from 'node:path'
import type { AnsibleEvent } from '@shared/bridge/events'
import type { RunEvent, RunOptions, TagsResult } from '@shared/run'
import type { Controller } from '../bridge/controller'
import { runAnsible } from '../bridge/ansible-runner'
import { insideProject } from '../inventory/sources'
import { runAnsibleWithVault } from '../vault/run'
import type { VaultService } from '../vault/service'
import { buildRunArgs, parseTags, RunInputError } from './args'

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
    emit: (event: RunEvent) => void,
    signal?: AbortSignal,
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
      emit({ type: 'error', reason: 'busy', message: 'A run is already in progress.' })
      return
    }
    const tool = await this.deps.locateTool('ansible-playbook')
    if (!tool) {
      emit({
        type: 'error',
        reason: 'ansible-not-found',
        message: 'ansible-playbook was not found.',
      })
      return
    }

    this.running = true
    const startedAt = Date.now()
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
      if (!result.aborted) {
        const ok = result.exitCode === 0
        this.deps.notify?.({
          title: ok ? 'Playwerk: run finished' : 'Playwerk: run failed',
          body: `${options.playbook} (${options.mode === 'check' ? 'check' : 'run'}), ${Math.round(durationMs / 1000)} s`,
        })
      }
    } finally {
      this.running = false
    }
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
