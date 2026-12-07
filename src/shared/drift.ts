import type { DriftCheck } from './project'
import type { RunEvent } from './run'

/*
 * Drift: a server no longer matches the repository. A check run (`--check --diff`) that reports
 * `changed` for a task means that the task would change something now: the server has drifted.
 * `analyzeDrift` reads the events of such a run; it is pure, so it is tested with recorded events.
 */

export interface DriftTask {
  task: string
  action: string | undefined
  /** `file:line` of the task. */
  path: string | undefined
  /** What would change in files, as text (cut). */
  diff: string | undefined
  /**
   * The module reports `changed` whenever it runs (`command`, `shell`, `raw`, `script` without
   * `changed_when`), so this "drift" may be no drift at all.
   */
  alwaysChanged: boolean
}

export interface DriftHost {
  host: string
  tasks: DriftTask[]
}

export interface DriftAnalysis {
  /** Servers where at least one task would change something. */
  hosts: DriftHost[]
  /** Servers that failed or could not be reached: nothing is known about them. */
  failed: string[]
}

/** Modules that say `changed` for every run unless the task says better (`changed_when`). */
const ALWAYS_CHANGED = new Set(['command', 'shell', 'raw', 'script', 'win_command', 'win_shell'])

export function isAlwaysChangedModule(action: string | undefined): boolean {
  if (!action) return false
  return ALWAYS_CHANGED.has(action.split('.').at(-1) ?? action)
}

export const MAX_DRIFT_DIFF_CHARS = 20_000

function diffText(
  diffs: Array<{
    before?: string | undefined
    after?: string | undefined
    prepared?: string | undefined
  }>,
): string {
  const text = diffs
    .map((diff) => {
      if (diff.prepared) return diff.prepared
      const before = (diff.before ?? '')
        .split('\n')
        .filter((_, index, all) => index < all.length - 1 || all[index] !== '')
        .map((line) => `-${line}`)
      const after = (diff.after ?? '')
        .split('\n')
        .filter((_, index, all) => index < all.length - 1 || all[index] !== '')
        .map((line) => `+${line}`)
      return [...before, ...after].join('\n')
    })
    .filter((part) => part !== '')
    .join('\n')
  return text.length > MAX_DRIFT_DIFF_CHARS ? `${text.slice(0, MAX_DRIFT_DIFF_CHARS)}\n…` : text
}

export function analyzeDrift(events: RunEvent[]): DriftAnalysis {
  const actions = new Map<string, { action?: string | undefined; path?: string | undefined }>()
  const diffs = new Map<string, Array<NonNullable<DriftTask['diff']>>>()
  const hosts = new Map<string, DriftTask[]>()
  const failed = new Set<string>()
  const diffKey = (taskId: string | undefined, task: string, host: string) =>
    `${taskId ?? task}\u0000${host}`

  for (const event of events) {
    if (event.type !== 'ansible') continue
    const inner = event.event
    if (inner.type === 'task-start') {
      actions.set(inner.taskId, { action: inner.action, path: inner.path })
    } else if (inner.type === 'diff') {
      const key = diffKey(inner.taskId, inner.task, inner.host)
      diffs.set(key, [...(diffs.get(key) ?? []), diffText(inner.diffs)])
    } else if (inner.type === 'host-result') {
      if (inner.status === 'failed' || inner.status === 'unreachable') {
        // A failure that `ignore_errors` let pass is no reason to doubt the host.
        if (!inner.ignored) failed.add(inner.host)
        continue
      }
      if (inner.status !== 'changed') continue
      const info = inner.taskId ? actions.get(inner.taskId) : undefined
      const key = diffKey(inner.taskId, inner.task, inner.host)
      const diff = (diffs.get(key) ?? []).filter((part) => part !== '').join('\n')
      diffs.delete(key)
      const task: DriftTask = {
        task: inner.item ? `${inner.task} (${inner.item})` : inner.task,
        action: info?.action,
        path: info?.path,
        diff: diff === '' ? undefined : diff,
        // `changed_when` leaves its mark in the result; without it the module decides alone.
        alwaysChanged:
          isAlwaysChangedModule(info?.action) && !('changed_when_result' in inner.result),
      }
      hosts.set(inner.host, [...(hosts.get(inner.host) ?? []), task])
    }
  }
  return {
    hosts: [...hosts].map(([host, tasks]) => ({ host, tasks })),
    failed: [...failed],
  }
}

/** Drift that is real as far as the events tell: some task changes something and is not an always-changed one. */
export function hasRealDrift(analysis: DriftAnalysis): boolean {
  return analysis.hosts.some((host) => host.tasks.some((task) => !task.alwaysChanged))
}

export function checkKey(check: DriftCheck): string {
  return [check.playbook, check.limit ?? '', check.inventory ?? ''].join('\u0000')
}

/** Why a check did not run. */
export type DriftSkipReason = 'vault-locked' | 'busy' | 'no-ansible' | 'failed'

export type DriftStatus = 'never' | 'ok' | 'drift' | 'failed' | 'skipped'

/** The latest result of one check, as the window shows it. */
export interface DriftCheckState {
  check: DriftCheck
  status: DriftStatus
  /** When the latest run (or skip) was. */
  at: number | undefined
  /** The run in the history, for opening it. */
  runId: number | undefined
  analysis: DriftAnalysis | undefined
  skipped: DriftSkipReason | undefined
  /** A check of this one is running now. */
  running: boolean
  /** Only `always changed` tasks were reported: probably no drift. */
  onlyAlwaysChanged: boolean
  /** The next scheduled run (undefined without a schedule, or when it is due now). */
  nextAt: number | undefined
}

export interface DriftState {
  checks: DriftCheckState[]
  intervalMinutes: number
  /** The schedule is paused (tray menu) or the computer sleeps: nothing is checked until it goes on. */
  open: boolean
}

export type DriftCheckResult =
  { status: 'started' } | { status: 'busy' } | { status: 'no-checks' } | { status: 'vault-locked' }
