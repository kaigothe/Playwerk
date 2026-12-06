import { describe, expect, it } from 'vitest'
import type { SystemSample, SystemSampleResult } from '@shared/system-info'
import { openDatabase } from '../db/database'
import { MonitorService } from './service'

const MIN = 60_000
const sample = (diskPercent: number, load = 1): SystemSampleResult => ({
  status: 'ok',
  sample: {
    load: [load, 0, 0],
    cpus: 2,
    memory: { totalKb: 1000, availableKb: 500, swapTotalKb: 0, swapFreeKb: 0 },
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
  const alerts: [string, number][] = []
  let alertsOn = true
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
    alert: (host, percent) => alerts.push([host, percent]),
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
      ['web1', 91],
      ['web1', 92],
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
})
