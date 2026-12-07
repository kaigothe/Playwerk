import type { SystemSample } from './system-info'

/*
 * The load history (M3-07): every 5 minutes a few numbers per server, kept for 24 hours and drawn
 * as a chart. The measuring and storing is in the main process; what is pure lives here.
 */

export const MEASURE_INTERVAL_MS = 5 * 60_000
export const HISTORY_MS = 24 * 60 * 60_000

export type Metric = 'cpu' | 'mem' | 'disk'
export const METRICS: readonly Metric[] = ['cpu', 'mem', 'disk']

/** An alert for one measure: on or off, and the percentage at which it is raised. */
export interface AlertLimit {
  enabled: boolean
  percent: number
}
export type AlertLimits = Record<Metric, AlertLimit>

export const ALERT_LIMIT_MIN = 50
export const ALERT_LIMIT_MAX = 100
export const DEFAULT_ALERT_LIMITS: AlertLimits = {
  disk: { enabled: true, percent: 90 },
  mem: { enabled: true, percent: 90 },
  cpu: { enabled: true, percent: 90 },
}
/** CPU load only counts when it stays high: this many measurements in a row (3 x 5 minutes = 15 minutes). */
export const CPU_SUSTAINED_SAMPLES = 3

/** What is stored for one measurement, all in percent. */
export type Measurement = Record<Metric, number>

/**
 * CPU is the 1-minute load relative to the processors (100 = every processor busy; more means
 * programs wait), memory the share in use, disk the fullest real file system.
 */
export function measurementOf(sample: SystemSample): Measurement {
  const used = sample.memory.totalKb - sample.memory.availableKb
  return {
    cpu: Math.round((sample.load[0] / Math.max(sample.cpus, 1)) * 1000) / 10,
    mem: Math.round((used / Math.max(sample.memory.totalKb, 1)) * 1000) / 10,
    disk: sample.disks.reduce((max, disk) => Math.max(max, disk.usedPercent || 0), 0),
  }
}

export interface SeriesPoint {
  /** Epoch milliseconds. */
  at: number
  cpu?: number
  mem?: number
  disk?: number
}

export interface Series {
  host: string
  from: number
  to: number
  intervalMs: number
  points: SeriesPoint[]
}

/**
 * Cuts the points into runs without a hole: a gap of more than one and a half intervals (the
 * server was not reachable, or the app was off) ends a run, so the chart does not draw a line
 * across it.
 */
export function segments(points: SeriesPoint[], intervalMs: number): SeriesPoint[][] {
  const runs: SeriesPoint[][] = []
  let current: SeriesPoint[] = []
  for (const point of [...points].sort((a, b) => a.at - b.at)) {
    const last = current.at(-1)
    if (last && point.at - last.at > intervalMs * 1.5) {
      runs.push(current)
      current = []
    }
    current.push(point)
  }
  if (current.length > 0) runs.push(current)
  return runs
}

/** The holes between two points (and before the first, after the last, inside the window). */
export function gaps(
  points: SeriesPoint[],
  from: number,
  to: number,
  intervalMs: number,
): { from: number; to: number }[] {
  const times = points.map((p) => p.at).sort((a, b) => a - b)
  const found: { from: number; to: number }[] = []
  let previous = from
  for (const at of times) {
    if (at - previous > intervalMs * 1.5) found.push({ from: previous, to: at })
    previous = at
  }
  if (to - previous > intervalMs * 1.5) found.push({ from: previous, to })
  return found
}

/**
 * Whether a disk alert is due now: the value is at or above the limit and was below it before
 * (or unknown), so one alert per crossing and not one every five minutes.
 */
export function crossesLimit(
  previous: number | undefined,
  current: number,
  limit: number,
): boolean {
  return current >= limit && (previous === undefined || previous < limit)
}

/**
 * Whether an alert is due now for one measure. `history` holds the latest values, the current one
 * last. Disk and memory: the value is at or above the limit and was below it before (one alert per
 * crossing). CPU: the last `CPU_SUSTAINED_SAMPLES` values are all at or above the limit and the one
 * before them was not, so a short peak does not alert.
 */
export function alertDue(metric: Metric, history: readonly number[], limit: number): boolean {
  const current = history.at(-1)
  if (current === undefined) return false
  if (metric !== 'cpu') return crossesLimit(history.at(-2), current, limit)
  if (history.length < CPU_SUSTAINED_SAMPLES) return false
  const recent = history.slice(-CPU_SUSTAINED_SAMPLES)
  if (!recent.every((value) => value >= limit)) return false
  const before = history.at(-CPU_SUSTAINED_SAMPLES - 1)
  return before === undefined || before < limit
}
