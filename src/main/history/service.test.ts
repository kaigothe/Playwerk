import { describe, expect, it } from 'vitest'
import type { RunEvent, RunOptions } from '@shared/run'
import { MAX_STORED_EVENTS } from '@shared/history'
import { openDatabase } from '../db/database'
import { HistoryService } from './service'

const options = (over: Partial<RunOptions> = {}): RunOptions => ({
  playbook: 'playbooks/site.yml',
  tags: [],
  skipTags: [],
  mode: 'run',
  diff: false,
  become: false,
  extraVars: {},
  verbosity: 0,
  ...over,
})

const result = (host: string, task = 'Say hello'): RunEvent => ({
  type: 'ansible',
  event: {
    v: 1,
    type: 'host-result',
    task,
    host,
    status: 'ok',
    ignored: false,
    result: {},
  },
})

const finished = (exitCode: number | null, over: Partial<{ aborted: boolean }> = {}): RunEvent => ({
  type: 'finished',
  exitCode,
  aborted: false,
  timedOut: false,
  durationMs: 1200,
  ...over,
})

function setup(retentionDays = 90) {
  const { db } = openDatabase(':memory:')
  let now = 1_000_000_000_000
  let project: string | undefined = 'p1'
  const service = new HistoryService({
    db: () => db,
    project: () => Promise.resolve(project),
    retentionDays: () => Promise.resolve(retentionDays),
    now: () => now,
  })
  return {
    db,
    service,
    setNow: (value: number) => (now = value),
    setProject: (value: string | undefined) => (project = value),
  }
}

async function record(
  service: HistoryService,
  opts: RunOptions,
  events: RunEvent[],
  startedAt: number,
  git?: { commit: string; dirty: boolean },
) {
  const recorder = await service.begin(opts, startedAt, git)
  for (const event of events) recorder?.add(event)
}

describe('the run history', () => {
  it('keeps the options, the git commit and the events of a run, and reads them back', async () => {
    const { service } = setup()
    await record(
      service,
      options({ limit: 'web', tags: ['nginx'], mode: 'check', extraVars: { who: 'secret-name' } }),
      [{ type: 'started', startedAt: 5 }, result('web-1'), result('web-2'), finished(0)],
      5,
      { commit: 'a'.repeat(40), dirty: true },
    )
    const { runs } = await service.list()
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      playbook: 'playbooks/site.yml',
      limit: 'web',
      tags: ['nginx'],
      mode: 'check',
      gitCommit: 'a'.repeat(40),
      gitDirty: true,
      outcome: 'ok',
      exitCode: 0,
      durationMs: 1200,
      hosts: ['web-1', 'web-2'],
      extraVarNames: ['who'],
    })
    const detail = await service.detail(runs[0]!.id)
    if (detail.status !== 'ok') throw new Error('gone')
    expect(detail.events.map((e) => e.type)).toEqual(['started', 'ansible', 'ansible', 'finished'])
    // The value of an extra variable is never written down.
    expect(JSON.stringify(detail)).not.toContain('secret-name')
    expect(detail.options.extraVars).toEqual({ who: '' })
  })

  it('sorts the outcome: ok, failed, unreachable, aborted', async () => {
    const { service } = setup()
    await record(service, options(), [finished(0)], 1)
    await record(service, options(), [finished(2)], 2)
    await record(service, options(), [finished(4)], 3)
    await record(service, options(), [finished(null, { aborted: true })], 4)
    const { runs } = await service.list()
    expect(runs.map((run) => run.outcome)).toEqual(['aborted', 'unreachable', 'failed', 'ok'])
  })

  it('filters by playbook, host, outcome, mode and period', async () => {
    const { service } = setup()
    await record(service, options({ playbook: 'a.yml' }), [result('h1'), finished(0)], 100)
    await record(
      service,
      options({ playbook: 'b.yml', mode: 'check' }),
      [result('h2'), finished(2)],
      200,
    )
    await record(service, options({ playbook: 'b.yml' }), [result('h2'), finished(0)], 300)
    const ids = async (filter: Parameters<HistoryService['list']>[0]) =>
      (await service.list(filter)).runs.map((run) => run.started)
    expect(await ids({ playbook: 'b.yml' })).toEqual([300, 200])
    expect(await ids({ host: 'h1' })).toEqual([100])
    expect(await ids({ outcome: 'failed' })).toEqual([200])
    expect(await ids({ mode: 'check' })).toEqual([200])
    expect(await ids({ from: 150, to: 250 })).toEqual([200])
    const all = await service.list()
    expect(all.playbooks).toEqual(['a.yml', 'b.yml'])
    expect(all.hosts).toEqual(['h1', 'h2'])
  })

  it('keeps the projects apart', async () => {
    const { service, setProject } = setup()
    await record(service, options(), [finished(0)], 1)
    setProject('p2')
    expect((await service.list()).runs).toEqual([])
    setProject('p1')
    const id = (await service.list()).runs[0]!.id
    setProject('p2')
    expect(await service.detail(id)).toEqual({ status: 'gone' })
    await service.remove(id)
    setProject('p1')
    expect((await service.list()).runs).toHaveLength(1)
  })

  it('stores no events without an open project', async () => {
    const { service, setProject } = setup()
    setProject(undefined)
    expect(await service.begin(options(), 1, undefined)).toBeUndefined()
  })

  it('deletes runs and their events', async () => {
    const { service, db } = setup()
    await record(service, options(), [result('h'), finished(0)], 1)
    const id = (await service.list()).runs[0]!.id
    await service.remove(id)
    expect((await service.list()).runs).toEqual([])
    expect(db.prepare('SELECT COUNT(*) AS n FROM run_events').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT COUNT(*) AS n FROM run_hosts').get()).toEqual({ n: 0 })
  })

  it('prunes runs older than the retention', async () => {
    const { service, setNow } = setup(10)
    const day = 24 * 3600_000
    setNow(100 * day)
    await record(service, options(), [finished(0)], 80 * day)
    await record(service, options(), [finished(0)], 95 * day)
    expect(await service.prune()).toBe(1)
    expect((await service.list()).runs.map((run) => run.started)).toEqual([95 * day])
  })

  it('marks a run the app was closed in as aborted', async () => {
    const { service } = setup()
    await record(service, options(), [result('h')], 1)
    expect((await service.list()).runs[0]!.outcome).toBe('running')
    service.abandonUnfinished()
    expect((await service.list()).runs[0]!.outcome).toBe('aborted')
  })

  it('keeps at most a fixed number of events but always the summary', async () => {
    const { service } = setup()
    const many = Array.from({ length: MAX_STORED_EVENTS + 20 }, () => result('h'))
    await record(
      service,
      options(),
      [
        ...many,
        {
          type: 'ansible',
          event: {
            v: 1,
            type: 'stats',
            hosts: {
              h: {
                ok: 1,
                changed: 0,
                failures: 0,
                unreachable: 0,
                skipped: 0,
                rescued: 0,
                ignored: 0,
              },
            },
          },
        },
        finished(0),
      ],
      1,
    )
    const run = (await service.list()).runs[0]!
    expect(run.truncated).toBe(true)
    const detail = await service.detail(run.id)
    if (detail.status !== 'ok') throw new Error('gone')
    // started + the kept events + stats + finished
    expect(detail.events.length).toBe(MAX_STORED_EVENTS + 3)
    expect(detail.events.at(-2)).toMatchObject({ event: { type: 'stats' } })
  }, 60_000)

  it('cuts plain output: 100 lines of 1000 characters', async () => {
    const { service } = setup()
    const lines: RunEvent[] = Array.from({ length: 150 }, () => ({
      type: 'raw',
      line: 'x'.repeat(5000),
      stream: 'stderr',
    }))
    await record(service, options(), [...lines, finished(2)], 1)
    const detail = await service.detail((await service.list()).runs[0]!.id)
    if (detail.status !== 'ok') throw new Error('gone')
    const raw = detail.events.filter((e) => e.type === 'raw')
    expect(raw).toHaveLength(100)
    expect(raw[0]).toMatchObject({ line: 'x'.repeat(1000) })
  })
})
