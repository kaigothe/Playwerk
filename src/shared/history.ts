import type { RunEvent, RunOptions } from './run'

/*
 * The run history: every run and check is kept with its events, so that it can be looked at,
 * filtered and compared later. Nothing secret is stored (see `src/main/history/service.ts`).
 */

export const runOutcomes = ['ok', 'failed', 'unreachable', 'aborted', 'running'] as const
export type RunOutcome = (typeof runOutcomes)[number]

export type RunKind = 'run' | 'drift'

export interface RunRecord {
  id: number
  started: number
  finished: number | undefined
  /** Relative to the project. */
  playbook: string
  inventory: string | undefined
  limit: string | undefined
  tags: string[]
  skipTags: string[]
  mode: 'check' | 'run'
  /** `drift`: a regular check in the background (M4-06), not started by the user. */
  kind: RunKind
  diff: boolean
  become: boolean
  verbosity: number
  /** The names of the extra variables; their values are never stored. */
  extraVarNames: string[]
  /** The commit the project was at, if it is in a Git repository. */
  gitCommit: string | undefined
  /** Files were changed and not committed when the run started. */
  gitDirty: boolean | undefined
  durationMs: number | undefined
  exitCode: number | null | undefined
  outcome: RunOutcome
  /** The hosts that took part. */
  hosts: string[]
  /** More events than the limit: the rest was not kept. */
  truncated: boolean
}

export interface RunFilter {
  playbook?: string | undefined
  host?: string | undefined
  outcome?: RunOutcome | undefined
  mode?: 'check' | 'run' | undefined
  kind?: RunKind | undefined
  /** Milliseconds since 1970: runs that started in this period. */
  from?: number | undefined
  to?: number | undefined
  limit?: number | undefined
}

export const MAX_HISTORY_LIST = 500
/** Per run; further events are dropped and the run is marked `truncated`. */
export const MAX_STORED_EVENTS = 50_000
export const MAX_STORED_RAW_LINES = 100
export const HISTORY_RETENTION_MIN = 1
export const HISTORY_RETENTION_MAX = 3650

export interface RunHistoryList {
  runs: RunRecord[]
  /** All playbooks and hosts in the history, for the filter's choices. */
  playbooks: string[]
  hosts: string[]
}

export type RunDetailResult =
  { status: 'ok'; record: RunRecord; options: RunOptions; events: RunEvent[] } | { status: 'gone' }

/** One task of one host that came out differently in the two runs. */
export interface RunDifference {
  task: string
  host: string
  item: string | undefined
  /** `undefined`: the task did not run for this host in that run. */
  a: string | undefined
  b: string | undefined
}
