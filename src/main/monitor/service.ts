import type { DatabaseSync } from 'node:sqlite'
import {
  alertDue,
  CPU_SUSTAINED_SAMPLES,
  type AlertLimits,
  type Metric,
  HISTORY_MS,
  MEASURE_INTERVAL_MS,
  METRICS,
  measurementOf,
  type Series,
  type SeriesPoint,
} from '@shared/monitor'
import type { SystemSampleResult } from '@shared/system-info'

export interface MonitorDeps {
  db: () => DatabaseSync
  /** The open project: its key, the servers to measure and the inventory they come from. */
  project: () => Promise<{ key: string; hosts: string[]; source?: string } | undefined>
  /** Reads the server; undefined when it cannot be reached (that is a gap, not an error). */
  sample: (host: string, source?: string) => Promise<SystemSampleResult | undefined>
  /** The master switch of the alerts. */
  alertsEnabled: () => Promise<boolean>
  /** Which measures alert, and at what percentage. */
  alertLimits: () => Promise<AlertLimits>
  alert: (alert: { host: string; metric: Metric; percent: number; limit: number }) => void
  now?: () => number
  /** At most this many servers are read at the same time. */
  concurrency?: number
  /** A server that does not answer in this time counts as unreachable. */
  timeoutMs?: number
}

/** Runs `task` for each item, `limit` at a time. */
async function inParallel<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  const queue = [...items]
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item)
  })
  await Promise.all(workers)
}

/**
 * The load history: reads each chosen server of the open project, stores three percentages per
 * reading and forgets what is older than 24 hours. A server that does not answer leaves a gap.
 */
export class MonitorService {
  /** The latest values per server and measure, to alert once per crossing of a limit. */
  private readonly recent = new Map<string, number[]>()

  constructor(private readonly deps: MonitorDeps) {}

  private now() {
    return this.deps.now?.() ?? Date.now()
  }

  /** One round: all chosen servers, in parallel, each with a time limit. */
  async tick(): Promise<void> {
    const project = await this.deps.project()
    const at = this.now()
    if (project) {
      await inParallel(project.hosts, this.deps.concurrency ?? 5, async (host) => {
        const result = await this.read(host, project.source)
        if (result?.status !== 'ok') return
        this.store(project.key, host, at, result)
        await this.checkAlerts(project.key, host, measurementOf(result.sample))
      })
    }
    this.cleanup(at)
  }

  private async read(host: string, source?: string): Promise<SystemSampleResult | undefined> {
    const limit = this.deps.timeoutMs ?? 30_000
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        this.deps.sample(host, source).catch(() => undefined),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), limit)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  private store(
    project: string,
    host: string,
    at: number,
    result: Extract<SystemSampleResult, { status: 'ok' }>,
  ): void {
    const values = measurementOf(result.sample)
    const insert = this.deps
      .db()
      .prepare('INSERT INTO measurements (project, host, at, metric, value) VALUES (?,?,?,?,?)')
    for (const metric of METRICS) insert.run(project, host, at, metric, values[metric])
  }

  private async checkAlerts(
    project: string,
    host: string,
    values: Record<Metric, number>,
  ): Promise<void> {
    // The values are noted even while alerts are off, so that switching them on does not alert for what was already high.
    const due: Metric[] = []
    const limits = await this.deps.alertLimits()
    for (const metric of ['disk', 'mem', 'cpu'] as const) {
      const key = `${project}\n${host}\n${metric}`
      const history = [...(this.recent.get(key) ?? []), values[metric]].slice(
        -(CPU_SUSTAINED_SAMPLES + 1),
      )
      this.recent.set(key, history)
      const limit = limits[metric]
      if (limit.enabled && alertDue(metric, history, limit.percent)) due.push(metric)
    }
    if (due.length === 0 || !(await this.deps.alertsEnabled())) return
    for (const metric of due)
      this.deps.alert({ host, metric, percent: values[metric], limit: limits[metric].percent })
  }

  /** Deletes everything older than the history window (all projects). */
  cleanup(now = this.now()): number {
    return Number(
      this.deps
        .db()
        .prepare('DELETE FROM measurements WHERE at < ?')
        .run(now - HISTORY_MS).changes,
    )
  }

  /** The history of one server of the open project. */
  async series(host: string): Promise<Series> {
    const to = this.now()
    const from = to - HISTORY_MS
    const project = await this.deps.project()
    const points = new Map<number, SeriesPoint>()
    if (project) {
      const rows = this.deps
        .db()
        .prepare(
          'SELECT at, metric, value FROM measurements WHERE project = ? AND host = ? AND at >= ? ORDER BY at',
        )
        .all(project.key, host, from) as { at: number; metric: string; value: number }[]
      for (const row of rows) {
        const point = points.get(row.at) ?? { at: row.at }
        if (row.metric === 'cpu' || row.metric === 'mem' || row.metric === 'disk')
          point[row.metric] = row.value
        points.set(row.at, point)
      }
    }
    return { host, from, to, intervalMs: MEASURE_INTERVAL_MS, points: [...points.values()] }
  }
}
