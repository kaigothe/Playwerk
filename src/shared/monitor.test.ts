import { describe, expect, it } from 'vitest'
import { alertDue, crossesLimit, gaps, measurementOf, segments } from './monitor'
import type { SystemSample } from './system-info'

const MIN = 60_000
const sample = (over: Partial<SystemSample> = {}): SystemSample => ({
  load: [2, 1, 1],
  cpus: 4,
  memory: { totalKb: 1000, availableKb: 250, swapTotalKb: 0, swapFreeKb: 0 },
  disks: [
    { filesystem: 'a', mount: '/', sizeKb: 1, usedKb: 1, availableKb: 0, usedPercent: 40 },
    { filesystem: 'b', mount: '/data', sizeKb: 1, usedKb: 1, availableKb: 0, usedPercent: 93 },
  ],
  uptimeSeconds: 1,
  kernel: '6',
  ...over,
})

describe('measurementOf', () => {
  it('turns a sample into percent: load per processor, memory in use, the fullest disk', () => {
    expect(measurementOf(sample())).toEqual({ cpu: 50, mem: 75, disk: 93 })
  })

  it('lets the load go above 100 and copes with no disks', () => {
    expect(measurementOf(sample({ load: [9, 0, 0], cpus: 4, disks: [] }))).toMatchObject({
      cpu: 225,
      disk: 0,
    })
  })
})

describe('gaps in the history', () => {
  const at = (...minutes: number[]) => minutes.map((m) => ({ at: m * MIN }))

  it('cuts runs where more than one and a half intervals are missing', () => {
    const runs = segments(at(0, 5, 10, 25, 30), 5 * MIN)
    expect(runs.map((run) => run.map((p) => p.at / MIN))).toEqual([
      [0, 5, 10],
      [25, 30],
    ])
    // A single late measurement (7 minutes) is not a hole.
    expect(segments(at(0, 7, 12), 5 * MIN)).toHaveLength(1)
  })

  it('sorts the points and handles none', () => {
    expect(segments(at(10, 0, 5), 5 * MIN)[0]!.map((p) => p.at / MIN)).toEqual([0, 5, 10])
    expect(segments([], 5 * MIN)).toEqual([])
  })

  it('reports the holes, also at the start and the end of the window', () => {
    expect(gaps(at(20, 25, 50), 0, 60 * MIN, 5 * MIN)).toEqual([
      { from: 0, to: 20 * MIN },
      { from: 25 * MIN, to: 50 * MIN },
      { from: 50 * MIN, to: 60 * MIN },
    ])
    expect(gaps(at(0, 5, 10), 0, 12 * MIN, 5 * MIN)).toEqual([])
  })
})

describe('crossesLimit', () => {
  it('alerts once per crossing', () => {
    expect(crossesLimit(undefined, 91, 90)).toBe(true)
    expect(crossesLimit(80, 91, 90)).toBe(true)
    expect(crossesLimit(91, 95, 90)).toBe(false)
    expect(crossesLimit(95, 80, 90)).toBe(false)
    expect(crossesLimit(undefined, 50, 90)).toBe(false)
  })
})

describe('alertDue', () => {
  it('alerts for disk and memory once per crossing', () => {
    expect(alertDue('disk', [50, 91], 90)).toBe(true)
    expect(alertDue('mem', [91, 95], 90)).toBe(false)
    expect(alertDue('mem', [95, 60, 92], 90)).toBe(true)
    expect(alertDue('disk', [], 90)).toBe(false)
  })

  it('alerts for the CPU only after three measurements in a row, once', () => {
    expect(alertDue('cpu', [95], 90)).toBe(false)
    expect(alertDue('cpu', [95, 96], 90)).toBe(false)
    expect(alertDue('cpu', [95, 96, 97], 90)).toBe(true)
    expect(alertDue('cpu', [20, 95, 96, 97], 90)).toBe(true)
    expect(alertDue('cpu', [95, 96, 97, 98], 90)).toBe(false)
    expect(alertDue('cpu', [20, 95, 20, 96, 97], 90)).toBe(false)
  })
})
