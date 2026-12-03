import type { AnsibleEvent, HostStatus } from '@shared/bridge/events'
import type { RunEvent, RunOptions } from '@shared/run'

/*
 * The state of one run, built from its events: plays with tasks with the result of each host,
 * the summary, and a readable log made from the same events. Pure functions, so that they can be
 * tested with recorded events.
 */

export interface DiffEntry {
  before?: string | undefined
  after?: string | undefined
  prepared?: string | undefined
}

export interface HostResult {
  host: string
  status: HostStatus
  ignored: boolean
  msg?: string | undefined
  item?: string | undefined
  result: Record<string, unknown>
  diffs: DiffEntry[]
}

export interface TaskView {
  id: string
  name: string
  action?: string | undefined
  path?: string | undefined
  isHandler: boolean
  results: HostResult[]
  /** Diffs that came before the result of their host (Ansible reports the diff first). */
  pendingDiffs: Record<string, DiffEntry[]>
}

export interface PlayView {
  name: string
  hosts?: string | undefined
  tasks: TaskView[]
}

export interface HostStats {
  ok: number
  changed: number
  failures: number
  unreachable: number
  skipped: number
  rescued: number
  ignored: number
}

export type RunPhase = 'running' | 'finished' | 'error'

export interface RunState {
  phase: RunPhase
  options: RunOptions
  startedAt: number
  plays: PlayView[]
  stats: Record<string, HostStats> | undefined
  /** The log, as lines of text. Cut at `MAX_LOG_LINES`. */
  log: string[]
  logCut: boolean
  finished?: { exitCode: number | null; aborted: boolean; timedOut: boolean; durationMs: number }
  /** Why the run could not start. */
  error?: { reason: 'busy' | 'ansible-not-found' | 'invalid' | 'failed'; message: string }
}

export const MAX_LOG_LINES = 5000

export function initialRun(options: RunOptions): RunState {
  return {
    phase: 'running',
    options,
    startedAt: Date.now(),
    plays: [],
    stats: undefined,
    log: [],
    logCut: false,
  }
}

const STATUS_WORD: Record<HostStatus, string> = {
  ok: 'ok',
  changed: 'changed',
  failed: 'fatal',
  skipped: 'skipping',
  unreachable: 'unreachable',
}

/** The lines Ansible would have printed for an event, as close as the event allows. */
export function formatEvent(event: AnsibleEvent): string[] {
  switch (event.type) {
    case 'playbook-start':
      return []
    case 'play-start':
      return ['', `PLAY [${event.play}] ${'*'.repeat(40)}`]
    case 'task-start':
      return [
        '',
        `${event.isHandler ? 'RUNNING HANDLER' : 'TASK'} [${event.task}] ${'*'.repeat(40)}`,
      ]
    case 'host-result': {
      const item = event.item ? ` => (item=${event.item})` : ''
      const lines = [
        `${STATUS_WORD[event.status]}: [${event.host}]${item}${event.ignored ? ' (ignored)' : ''}`,
      ]
      if (event.msg && event.status !== 'ok' && event.status !== 'changed')
        lines.push(`    ${event.msg}`)
      return lines
    }
    case 'diff':
      return event.diffs.flatMap((diff) =>
        diff.prepared
          ? diff.prepared.split('\n')
          : [
              ...(diff.before !== undefined
                ? diff.before.split('\n').map((line) => `- ${line}`)
                : []),
              ...(diff.after !== undefined
                ? diff.after.split('\n').map((line) => `+ ${line}`)
                : []),
            ],
      )
    case 'stats':
      return [
        '',
        `PLAY RECAP ${'*'.repeat(40)}`,
        ...Object.entries(event.hosts).map(
          ([host, s]) =>
            `${host.padEnd(24)}: ok=${s.ok}  changed=${s.changed}  unreachable=${s.unreachable}  failed=${s.failures}  skipped=${s.skipped}  rescued=${s.rescued}  ignored=${s.ignored}`,
        ),
      ]
  }
}

function addLog(state: RunState, lines: string[]): RunState {
  if (lines.length === 0 || state.logCut) return state
  const log = [...state.log, ...lines]
  if (log.length <= MAX_LOG_LINES) return { ...state, log }
  return { ...state, log: log.slice(0, MAX_LOG_LINES), logCut: true }
}

function applyAnsible(state: RunState, event: AnsibleEvent): RunState {
  switch (event.type) {
    case 'play-start':
      return {
        ...state,
        plays: [...state.plays, { name: event.play, hosts: event.hosts, tasks: [] }],
      }
    case 'task-start': {
      const plays =
        state.plays.length > 0 ? [...state.plays] : [{ name: '', tasks: [] } as PlayView]
      const last = plays.length - 1
      plays[last] = {
        ...plays[last]!,
        tasks: [
          ...plays[last]!.tasks,
          {
            id: event.taskId,
            name: event.task,
            action: event.action,
            path: event.path,
            isHandler: event.isHandler,
            results: [],
            pendingDiffs: {},
          },
        ],
      }
      return { ...state, plays }
    }
    case 'host-result':
      return {
        ...state,
        plays: updateTask(state.plays, event.taskId, event.task, (task) => {
          const { [event.host]: diffs = [], ...pendingDiffs } = task.pendingDiffs
          return {
            ...task,
            pendingDiffs,
            results: [
              ...task.results,
              {
                host: event.host,
                status: event.status,
                ignored: event.ignored,
                msg: event.msg,
                item: event.item,
                result: event.result,
                diffs,
              },
            ],
          }
        }),
      }
    case 'diff':
      return {
        ...state,
        // Ansible reports the diff of a host just before its result: it waits for it.
        plays: updateTask(state.plays, event.taskId, event.task, (task) => ({
          ...task,
          pendingDiffs: {
            ...task.pendingDiffs,
            [event.host]: [...(task.pendingDiffs[event.host] ?? []), ...event.diffs],
          },
        })),
      }
    case 'stats':
      return { ...state, stats: event.hosts }
    default:
      return state
  }
}

/** Finds the task by id (or, for events without one, the latest task of that name) and changes it. */
function updateTask(
  plays: PlayView[],
  taskId: string | undefined,
  name: string,
  change: (task: TaskView) => TaskView,
): PlayView[] {
  for (let p = plays.length - 1; p >= 0; p--) {
    const tasks = plays[p]!.tasks
    const t = tasks.findLastIndex((task) =>
      taskId !== undefined ? task.id === taskId : task.name === name,
    )
    if (t < 0) continue
    const next = [...plays]
    const nextTasks = [...tasks]
    nextTasks[t] = change(tasks[t]!)
    next[p] = { ...plays[p]!, tasks: nextTasks }
    return next
  }
  return plays
}

/** Applies one event of the stream to the state of the run. */
export function applyRunEvent(state: RunState, event: RunEvent): RunState {
  switch (event.type) {
    case 'started':
      return { ...state, startedAt: event.startedAt }
    case 'ansible':
      return addLog(applyAnsible(state, event.event), formatEvent(event.event))
    case 'raw':
      return addLog(state, [event.line])
    case 'finished':
      return {
        ...state,
        phase: 'finished',
        finished: {
          exitCode: event.exitCode,
          aborted: event.aborted,
          timedOut: event.timedOut,
          durationMs: event.durationMs,
        },
      }
    case 'error':
      return { ...state, phase: 'error', error: { reason: event.reason, message: event.message } }
  }
}

/** Which tasks changed something on which host: the summary of a check, before a real run. */
export function summarizeChanges(plays: PlayView[]): Record<string, string[]> {
  const changed: Record<string, string[]> = {}
  for (const play of plays) {
    for (const task of play.tasks) {
      for (const result of task.results) {
        if (result.status !== 'changed') continue
        const list = (changed[result.host] ??= [])
        if (!list.includes(task.name)) list.push(task.name)
      }
    }
  }
  return changed
}

/** The options that make two runs "the same run" for deciding whether a check applies to a real run. */
export function runKey(options: RunOptions): string {
  const { playbook, source, limit, tags, skipTags, extraVars, become } = options
  return JSON.stringify({
    playbook,
    source,
    limit,
    tags: [...tags].sort(),
    skipTags: [...skipTags].sort(),
    extraVars,
    become,
  })
}

/** How a finished run went, in one word. */
export function outcomeOf(
  state: RunState,
): 'success' | 'failed' | 'unreachable' | 'aborted' | 'timeout' | undefined {
  const finished = state.finished
  if (!finished) return undefined
  if (finished.aborted) return 'aborted'
  if (finished.timedOut) return 'timeout'
  if (finished.exitCode === 0) return 'success'
  if (finished.exitCode === 4) return 'unreachable'
  return 'failed'
}
