import { describe, expect, it } from 'vitest'
import type { RunEvent, RunOptions } from '@shared/run'
import { openDatabase } from '../db/database'
import { HistoryService } from '../history/service'
import { DriftService, type DriftProject } from './service'

const result = (host: string, status: 'ok' | 'changed' | 'failed'): RunEvent => ({
  type: 'ansible',
  event: {
    v: 1,
    type: 'host-result',
    taskId: '1',
    task: 'Copy motd',
    host,
    status,
    ignored: false,
    result: {},
  },
})

function setup(
  config: DriftProject['config'] = { checks: [{ playbook: 'site.yml' }], intervalMinutes: 60 },
) {
  const { db } = openDatabase(':memory:')
  let now = 10_000_000
  let locked = false
  let next: RunEvent[] | 'busy' | 'no-ansible' | 'failed' = []
  const options: RunOptions[] = []
  const notes: string[] = []
  const history = new HistoryService({
    db: () => db,
    project: () => Promise.resolve('p'),
    retentionDays: () => Promise.resolve(90),
    now: () => now,
  })
  const service = new DriftService({
    project: () => Promise.resolve({ path: '/p', config }),
    run: async (opts) => {
      options.push(opts)
      if (typeof next === 'string') return next
      // What the run service does: the run lands in the history as a drift run.
      const recorder = await history.begin(opts, now, undefined, 'drift')
      const events: RunEvent[] = [
        { type: 'started', startedAt: now },
        ...next,
        { type: 'finished', exitCode: 0, aborted: false, timedOut: false, durationMs: 5 },
      ]
      for (const event of events) recorder?.add(event)
      return events
    },
    vaultLocked: () => Promise.resolve(locked),
    history,
    notify: ({ body }) => notes.push(body),
    now: () => now,
  })
  return {
    service,
    options,
    notes,
    advance: (ms: number) => (now += ms),
    setLocked: (value: boolean) => (locked = value),
    setNext: (value: typeof next) => (next = value),
  }
}

describe('drift detection', () => {
  it('runs the check in check mode with diff, and reports hosts with drift', async () => {
    const t = setup()
    t.setNext([result('web-1', 'ok'), result('web-2', 'changed')])
    expect(await t.service.checkNow()).toEqual({ status: 'started' })
    await t.service.idle()
    expect(t.options[0]).toMatchObject({
      playbook: 'site.yml',
      mode: 'check',
      diff: true,
      become: false,
    })
    const state = await t.service.state()
    expect(state.checks[0]).toMatchObject({ status: 'drift', running: false })
    expect(state.checks[0]!.analysis!.hosts.map((host) => host.host)).toEqual(['web-2'])
  })

  it('reports no drift when nothing would change', async () => {
    const t = setup()
    t.setNext([result('web-1', 'ok')])
    await t.service.checkNow()
    await t.service.idle()
    expect((await t.service.state()).checks[0]!.status).toBe('ok')
  })

  it('says failed for a check where a host failed and there is no drift', async () => {
    const t = setup()
    t.setNext([result('web-1', 'failed')])
    await t.service.checkNow()
    await t.service.idle()
    expect((await t.service.state()).checks[0]!.status).toBe('failed')
  })

  it('skips a check with a locked vault and says so, without running anything', async () => {
    const t = setup()
    t.setLocked(true)
    expect(await t.service.checkNow()).toEqual({ status: 'vault-locked' })
    expect(t.options).toEqual([])
    expect((await t.service.state()).checks[0]).toMatchObject({
      status: 'skipped',
      skipped: 'vault-locked',
    })
    // The scheduled run skips it too, and does not fail.
    await t.service.tick()
    expect(t.options).toEqual([])
  })

  it('runs only what is due, and tries a skipped check again at the next look', async () => {
    const t = setup()
    t.setNext([result('web-1', 'ok')])
    await t.service.tick()
    expect(t.options).toHaveLength(1)
    t.advance(30 * 60_000)
    await t.service.tick()
    expect(t.options).toHaveLength(1) // not due: the interval is 60 minutes
    t.advance(31 * 60_000)
    await t.service.tick()
    expect(t.options).toHaveLength(2)
    // A run that was busy is tried again at once.
    t.advance(61 * 60_000)
    t.setNext('busy')
    await t.service.tick()
    expect((await t.service.state()).checks[0]).toMatchObject({
      status: 'skipped',
      skipped: 'busy',
    })
    t.setNext([result('web-1', 'ok')])
    t.advance(60_000)
    await t.service.tick()
    expect((await t.service.state()).checks[0]!.status).toBe('ok')
  })

  it('tells about new drift once, not at every check', async () => {
    const t = setup()
    t.setNext([result('web-1', 'ok')])
    await t.service.tick()
    expect(t.notes).toEqual([])
    t.advance(61 * 60_000)
    t.setNext([result('web-1', 'changed')])
    await t.service.tick()
    expect(t.notes).toEqual(['site.yml: web-1'])
    t.advance(61 * 60_000)
    await t.service.tick() // the same drift again
    expect(t.notes).toHaveLength(1)
    t.advance(61 * 60_000)
    t.setNext([result('web-1', 'changed'), result('web-2', 'changed')])
    await t.service.tick()
    expect(t.notes).toEqual(['site.yml: web-1', 'site.yml: web-2'])
  })

  it('does not announce a manual check', async () => {
    const t = setup()
    t.setNext([result('web-1', 'changed')])
    await t.service.checkNow()
    await t.service.idle()
    expect(t.notes).toEqual([])
  })

  it('has nothing to do without checks in the project file', async () => {
    const t = setup({ checks: [], intervalMinutes: 60 })
    expect(await t.service.checkNow()).toEqual({ status: 'no-checks' })
    await t.service.tick()
    expect(t.options).toEqual([])
    expect((await t.service.state()).checks).toEqual([])
  })
})
