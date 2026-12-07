import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import {
  MAX_HISTORY_LIST,
  MAX_STORED_EVENTS,
  MAX_STORED_RAW_LINES,
  type RunDetailResult,
  type RunFilter,
  type RunHistoryList,
  type RunKind,
  type RunOutcome,
  type RunRecord,
} from '@shared/history'
import type { RunEvent, RunOptions } from '@shared/run'
import type { GitCommitInfo } from '../git/commit'

/*
 * The run history in the local database. What is stored, and what is not:
 *  - the events of the callback plugin: Ansible has already replaced the result of a `no_log`
 *    task by "censored" and left the diff out, so nothing is censored a second time here;
 *  - the options of the run, but of the extra variables only the NAMES (they are typed into
 *    the window and may be anything; the values are never written down);
 *  - no vault password, ever: the history never sees it;
 *  - plain output lines (warnings, errors before the first play): at most 100 lines of 1000
 *    characters per run.
 */

const MAX_RAW_LINE = 1000
const FLUSH_EVERY = 100

export interface HistoryDeps {
  db: () => DatabaseSync
  /** The key of the open project (see `projectKey`), or undefined without one. */
  project: () => Promise<string | undefined>
  retentionDays: () => Promise<number>
  now?: () => number
}

/** What the run feeds into its record. */
export interface RunRecorder {
  add(event: RunEvent): void
}

interface Row {
  id: number
  started: number
  finished: number | null
  playbook: string
  inventory: string | null
  host_limit: string | null
  options: string
  mode: string
  git_commit: string | null
  git_dirty: number | null
  kind: string
  duration_ms: number | null
  exit_code: number | null
  outcome: string | null
  truncated: number
}

/** The options as they are kept: the values of the extra variables are gone. */
function storedOptions(options: RunOptions): RunOptions {
  return {
    ...options,
    extraVars: Object.fromEntries(Object.keys(options.extraVars).map((name) => [name, ''])),
  }
}

export function outcomeOf(event: Extract<RunEvent, { type: 'finished' }>): RunOutcome {
  if (event.aborted || event.timedOut) return 'aborted'
  if (event.exitCode === 0) return 'ok'
  if (event.exitCode === 4) return 'unreachable'
  return 'failed'
}

export class HistoryService {
  constructor(private readonly deps: HistoryDeps) {}

  private now() {
    return this.deps.now?.() ?? Date.now()
  }

  /** Starts the record of a run. `undefined` without an open project. */
  async begin(
    options: RunOptions,
    startedAt: number,
    git: GitCommitInfo | undefined,
    kind: RunKind = 'run',
  ): Promise<RunRecorder | undefined> {
    const project = await this.deps.project()
    if (!project) return undefined
    const db = this.deps.db()
    const id = Number(
      db
        .prepare(
          `INSERT INTO runs (project, started, playbook, target, inventory, host_limit, options, mode,
                             git_commit, git_dirty, kind, outcome)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,'running')`,
        )
        .run(
          project,
          startedAt,
          options.playbook,
          options.limit ?? '',
          options.source ?? null,
          options.limit ?? null,
          JSON.stringify(storedOptions(options)),
          options.mode,
          git?.commit ?? null,
          git === undefined ? null : git.dirty ? 1 : 0,
          kind,
        ).lastInsertRowid,
    )
    let seq = 0
    let raw = 0
    let truncated = false
    let buffer: Array<[number, string]> = []
    const hosts = new Set<string>()
    const insertEvent = db.prepare('INSERT INTO run_events (run_id, seq, data) VALUES (?,?,?)')
    const insertHost = db.prepare('INSERT OR IGNORE INTO run_hosts (run_id, host) VALUES (?,?)')

    const flush = () => {
      if (buffer.length === 0 && hosts.size === 0) return
      db.exec('BEGIN')
      try {
        for (const [n, data] of buffer) insertEvent.run(id, n, data)
        for (const host of hosts) insertHost.run(id, host)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      buffer = []
      hosts.clear()
    }
    const keep = (event: RunEvent) => {
      buffer.push([seq++, JSON.stringify(event)])
      if (buffer.length >= FLUSH_EVERY) flush()
    }

    return {
      add: (event) => {
        switch (event.type) {
          case 'ansible': {
            const inner = event.event
            if (inner.type === 'host-result' || inner.type === 'diff') hosts.add(inner.host)
            if (inner.type === 'stats') for (const host of Object.keys(inner.hosts)) hosts.add(host)
            // The summary is always kept; the rest only up to the limit.
            if (seq >= MAX_STORED_EVENTS && inner.type !== 'stats') {
              truncated = true
              return
            }
            keep(event)
            return
          }
          case 'raw':
            if (raw >= MAX_STORED_RAW_LINES) return
            raw++
            keep({ ...event, line: event.line.slice(0, MAX_RAW_LINE) })
            return
          case 'finished': {
            flush()
            db.prepare(
              `UPDATE runs SET finished = ?, duration_ms = ?, exit_code = ?, outcome = ?, truncated = ?
               WHERE id = ?`,
            ).run(
              this.now(),
              event.durationMs,
              event.exitCode,
              outcomeOf(event),
              truncated ? 1 : 0,
              id,
            )
            return
          }
          default:
            return
        }
      },
    }
  }

  private record(row: Row, hosts: string[]): RunRecord {
    const options = JSON.parse(row.options) as Partial<RunOptions>
    return {
      id: row.id,
      started: row.started,
      finished: row.finished ?? undefined,
      playbook: row.playbook,
      inventory: row.inventory ?? undefined,
      limit: row.host_limit ?? undefined,
      tags: options.tags ?? [],
      skipTags: options.skipTags ?? [],
      mode: row.mode === 'check' ? 'check' : 'run',
      kind: row.kind === 'drift' ? 'drift' : 'run',
      diff: options.diff ?? false,
      become: options.become ?? false,
      verbosity: options.verbosity ?? 0,
      extraVarNames: Object.keys(options.extraVars ?? {}),
      gitCommit: row.git_commit ?? undefined,
      gitDirty: row.git_dirty === null ? undefined : row.git_dirty === 1,
      durationMs: row.duration_ms ?? undefined,
      exitCode: row.finished === null ? undefined : row.exit_code,
      outcome: (row.outcome ?? 'running') as RunOutcome,
      hosts,
      truncated: row.truncated === 1,
    }
  }

  private hostsOf(ids: number[]): Map<number, string[]> {
    const map = new Map<number, string[]>()
    if (ids.length === 0) return map
    const rows = this.deps
      .db()
      .prepare(
        `SELECT run_id, host FROM run_hosts WHERE run_id IN (${ids.map(() => '?').join(',')}) ORDER BY host`,
      )
      .all(...ids) as Array<{ run_id: number; host: string }>
    for (const { run_id, host } of rows) map.set(run_id, [...(map.get(run_id) ?? []), host])
    return map
  }

  /** The runs of the open project, newest first. */
  async list(filter: RunFilter = {}): Promise<RunHistoryList> {
    const project = await this.deps.project()
    if (!project) return { runs: [], playbooks: [], hosts: [] }
    const db = this.deps.db()
    const where = ['project = ?']
    const args: SQLInputValue[] = [project]
    const add = (condition: string, value: SQLInputValue) => {
      where.push(condition)
      args.push(value)
    }
    if (filter.playbook) add('playbook = ?', filter.playbook)
    if (filter.mode) add('mode = ?', filter.mode)
    if (filter.kind) add('kind = ?', filter.kind)
    if (filter.outcome) add('outcome = ?', filter.outcome)
    if (filter.from !== undefined) add('started >= ?', filter.from)
    if (filter.to !== undefined) add('started <= ?', filter.to)
    if (filter.host)
      add('EXISTS (SELECT 1 FROM run_hosts WHERE run_id = runs.id AND host = ?)', filter.host)
    const limit = Math.min(Math.max(filter.limit ?? 200, 1), MAX_HISTORY_LIST)
    const rows = db
      .prepare(
        `SELECT * FROM runs WHERE ${where.join(' AND ')} ORDER BY started DESC, id DESC LIMIT ?`,
      )
      .all(...args, limit) as unknown as Row[]
    const hosts = this.hostsOf(rows.map((row) => row.id))
    const playbooks = (
      db
        .prepare('SELECT DISTINCT playbook FROM runs WHERE project = ? ORDER BY playbook')
        .all(project) as Array<{ playbook: string }>
    ).map((row) => row.playbook)
    const allHosts = (
      db
        .prepare(
          `SELECT DISTINCT host FROM run_hosts WHERE run_id IN (SELECT id FROM runs WHERE project = ?) ORDER BY host`,
        )
        .all(project) as Array<{ host: string }>
    ).map((row) => row.host)
    return {
      runs: rows.map((row) => this.record(row, hosts.get(row.id) ?? [])),
      playbooks,
      hosts: allHosts,
    }
  }

  /** One run with all its events, as the live view got them. */
  async detail(id: number): Promise<RunDetailResult> {
    const project = await this.deps.project()
    if (!project) return { status: 'gone' }
    const db = this.deps.db()
    const row = db.prepare('SELECT * FROM runs WHERE id = ? AND project = ?').get(id, project) as
      Row | undefined
    if (!row) return { status: 'gone' }
    const stored = db
      .prepare('SELECT data FROM run_events WHERE run_id = ? ORDER BY seq')
      .all(id) as Array<{ data: string }>
    const events: RunEvent[] = [{ type: 'started', startedAt: row.started }]
    for (const { data } of stored) events.push(JSON.parse(data) as RunEvent)
    const record = this.record(row, this.hostsOf([id]).get(id) ?? [])
    if (row.finished !== null)
      events.push({
        type: 'finished',
        exitCode: row.exit_code,
        aborted: record.outcome === 'aborted',
        timedOut: false,
        durationMs: row.duration_ms ?? 0,
      })
    return { status: 'ok', record, options: JSON.parse(row.options) as RunOptions, events }
  }

  async remove(id: number): Promise<void> {
    const project = await this.deps.project()
    if (!project) return
    this.deps.db().prepare('DELETE FROM runs WHERE id = ? AND project = ?').run(id, project)
  }

  /** At the start of the app: a run still marked as running was cut off by the end of the app. */
  abandonUnfinished(): void {
    this.deps
      .db()
      .prepare(`UPDATE runs SET outcome = 'aborted', finished = ? WHERE outcome = 'running'`)
      .run(this.now())
  }

  /** Deletes runs older than the retention (of every project). */
  async prune(): Promise<number> {
    const cutoff = this.now() - (await this.deps.retentionDays()) * 24 * 3600_000
    return Number(this.deps.db().prepare('DELETE FROM runs WHERE started < ?').run(cutoff).changes)
  }
}
