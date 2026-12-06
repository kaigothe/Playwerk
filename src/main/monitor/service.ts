import type { DatabaseSync } from 'node:sqlite'
import {
  DISK_ALERT_PERCENT,
  HISTORY_MS,
  MEASURE_INTERVAL_MS,
  METRICS,
  crossesLimit,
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
  alertsEnabled: () => Promise<boolean>
  alert: (host: string, diskPercent: number) => void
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
  /** The last disk value per server, to alert once per crossing of the limit. */
  private readonly lastDisk = new Map<string, number>()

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
        await this.checkAlert(project.key, host, measurementOf(result.sample).disk)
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

  private async checkAlert(project: string, host: string, disk: number): Promise<void> {
    const key = `${project}\n${host}`
    const previous = this.lastDisk.get(key)
    this.lastDisk.set(key, disk)
    if (crossesLimit(previous, disk, DISK_ALERT_PERCENT) && (await this.deps.alertsEnabled()))
      this.deps.alert(host, disk)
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
