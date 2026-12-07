import { describe, expect, it } from 'vitest'
import type { SystemSample, SystemSampleResult } from '@shared/system-info'
import { openDatabase } from '../db/database'
import { DEFAULT_ALERT_LIMITS, type AlertLimits } from '@shared/monitor'
import { MonitorService } from './service'

const MIN = 60_000
const sample = (diskPercent: number, load = 1, memUsedPercent = 50): SystemSampleResult => ({
  status: 'ok',
  sample: {
    load: [load, 0, 0],
    cpus: 2,
    memory: {
      totalKb: 1000,
      availableKb: 1000 - memUsedPercent * 10,
      swapTotalKb: 0,
      swapFreeKb: 0,
    },
    disks: [
      {
        filesystem: 'a',
        mount: '/',
        sizeKb: 1,
        usedKb: 1,
        availableKb: 0,
        usedPercent: diskPercent,
      },
    ],
    uptimeSeconds: 1,
    kernel: 'x',
  } satisfies SystemSample,
})

function setup(
  readings: Record<string, SystemSampleResult | undefined | 'hang'>,
  hosts = Object.keys(readings),
) {
  const { db } = openDatabase(':memory:')
  let now = 1_700_000_000_000
  const alerts: Array<[string, string, number]> = []
  let alertsOn = true
  let limits: AlertLimits = DEFAULT_ALERT_LIMITS
  let project: string | undefined = 'p1'
  const service = new MonitorService({
    db: () => db,
    project: async () => (project ? { key: project, hosts } : undefined),
    sample: async (host) => {
      const reading = readings[host]
      if (reading === 'hang') return new Promise(() => undefined)
      return reading
    },
    alertsEnabled: async () => alertsOn,
    alertLimits: async () => limits,
    alert: ({ host, metric, percent }) => alerts.push([host, metric, percent]),
    now: () => now,
    timeoutMs: 20,
  })
  return {
    service,
    db,
    alerts,
    advance: (ms: number) => (now += ms),
    readings,
    setAlerts: (on: boolean) => (alertsOn = on),
    setLimits: (value: AlertLimits) => (limits = value),
    switchProject: (key: string | undefined) => (project = key),
  }
}

describe('MonitorService', () => {
  it('stores cpu, memory and disk per server and gives them back as a series', async () => {
    const t = setup({ web1: sample(40, 1), db1: sample(60, 2) })
    await t.service.tick()
    t.advance(5 * MIN)
    await t.service.tick()
    const series = await t.service.series('web1')
    expect(series.points).toHaveLength(2)
    expect(series.points[0]).toMatchObject({ cpu: 50, mem: 50, disk: 40 })
    expect((await t.service.series('db1')).points[0]).toMatchObject({ cpu: 100, disk: 60 })
  })

  it('leaves a gap for a server that cannot be reached or does not answer in time', async () => {
    const t = setup({ ok: sample(10), down: undefined, slow: 'hang' })
    await t.service.tick()
    expect((await t.service.series('ok')).points).toHaveLength(1)
    expect((await t.service.series('down')).points).toHaveLength(0)
    expect((await t.service.series('slow')).points).toHaveLength(0)
  })

  it('ignores a system that is not Linux', async () => {
    const t = setup({ bsd: { status: 'unsupported', system: 'FreeBSD' } })
    await t.service.tick()
    expect((await t.service.series('bsd')).points).toEqual([])
  })

  it('forgets what is older than 24 hours', async () => {
    const t = setup({ web1: sample(10) })
    await t.service.tick()
    t.advance(23 * 60 * MIN)
    await t.service.tick()
    expect((await t.service.series('web1')).points).toHaveLength(2)
    t.advance(2 * 60 * MIN)
    await t.service.tick()
    // The first reading is 25 hours old now.
    expect((await t.service.series('web1')).points).toHaveLength(2)
    expect(Number(t.db.prepare('SELECT COUNT(*) AS n FROM measurements').get()!['n'])).toBe(6)
  })

  it('alerts once when a disk crosses the limit, again after it fell below', async () => {
    const t = setup({ web1: sample(50) })
    const reading = (percent: number) => {
      t.readings['web1'] = sample(percent)
      return t.service.tick()
    }
    await reading(50)
    await reading(91)
    await reading(95)
    await reading(70)
    await reading(92)
    expect(t.alerts).toEqual([
      ['web1', 'disk', 91],
      ['web1', 'disk', 92],
    ])
  })

  it('does not alert when alerts are switched off, and keeps projects apart', async () => {
    const t = setup({ web1: sample(99) })
    t.setAlerts(false)
    await t.service.tick()
    expect(t.alerts).toEqual([])
    t.switchProject('p2')
    expect((await t.service.series('web1')).points).toEqual([])
    t.switchProject(undefined)
    await t.service.tick()
    expect(t.alerts).toEqual([])
  })

  it('alerts for memory like for the disk: once per crossing', async () => {
    const t = setup({ web1: sample(10) })
    const reading = (mem: number) => {
      t.readings['web1'] = sample(10, 1, mem)
      return t.service.tick()
    }
    await reading(50)
    await reading(93)
    await reading(95)
    await reading(60)
    await reading(91)
    expect(t.alerts).toEqual([
      ['web1', 'mem', 93],
      ['web1', 'mem', 91],
    ])
  })

  it('alerts for the CPU only when the load stays high for three measurements (15 minutes), once', async () => {
    const t = setup({ web1: sample(10) })
    const reading = (load: number) => {
      t.readings['web1'] = sample(10, load)
      return t.service.tick()
    }
    // A short peak: two high values and down again.
    await reading(1.9)
    await reading(1.9)
    await reading(0.5)
    expect(t.alerts).toEqual([])
    // Three in a row.
    await reading(1.9)
    await reading(1.95)
    expect(t.alerts).toEqual([])
    await reading(2)
    expect(t.alerts).toEqual([['web1', 'cpu', 100]])
    // Staying high does not alert again.
    await reading(2)
    await reading(2)
    expect(t.alerts).toHaveLength(1)
  })

  it('uses the limit that was set, and nothing for a measure that is switched off', async () => {
    const t = setup({ web1: sample(80, 1, 80) })
    await t.service.tick()
    expect(t.alerts).toEqual([])
    t.setLimits({
      ...DEFAULT_ALERT_LIMITS,
      disk: { enabled: true, percent: 75 },
      mem: { enabled: false, percent: 75 },
    })
    t.readings['web1'] = sample(80, 1, 80)
    // The values were noted while no limit was crossed: 80 was above 75 already, so no new crossing.
    await t.service.tick()
    expect(t.alerts).toEqual([])
    t.readings['web1'] = sample(70, 1, 80)
    await t.service.tick()
    t.readings['web1'] = sample(80, 1, 80)
    await t.service.tick()
    // Disk crossed 75 from below: one alert; memory is off: none.
    expect(t.alerts).toEqual([['web1', 'disk', 80]])
  })

  it('does not alert for what was already high when alerts are switched on', async () => {
    const t = setup({ web1: sample(99) })
    t.setAlerts(false)
    await t.service.tick()
    t.setAlerts(true)
    await t.service.tick()
    expect(t.alerts).toEqual([])
  })
})
