import { describe, expect, it } from 'vitest'
import type { AnsibleEvent } from '@shared/bridge/events'
import type { RunEvent, RunOptions } from '@shared/run'
import {
  applyRunEvent,
  formatEvent,
  initialRun,
  MAX_LOG_LINES,
  outcomeOf,
  type RunState,
} from './run-model'

const options: RunOptions = {
  playbook: 'playbooks/events.yml',
  tags: [],
  skipTags: [],
  mode: 'check',
  diff: true,
  become: false,
  extraVars: {},
  verbosity: 0,
}

type WithoutVersion<T> = T extends unknown ? Omit<T, 'v'> : never

const ansible = (event: WithoutVersion<AnsibleEvent>): RunEvent => ({
  type: 'ansible',
  event: { v: 1, ...event } as AnsibleEvent,
})

const play = ansible({ type: 'play-start', play: 'Event sample', hosts: 'localhost' })
const task = (id: string, name: string) =>
  ansible({ type: 'task-start', taskId: id, task: name, action: 'x', isHandler: false })
const result = (taskId: string, host: string, status: 'ok' | 'changed' | 'failed', extra = {}) =>
  ansible({
    type: 'host-result',
    taskId,
    task: 't',
    host,
    status,
    ignored: false,
    result: {},
    ...extra,
  })

function run(events: RunEvent[]): RunState {
  return events.reduce(applyRunEvent, initialRun(options))
}

describe('applyRunEvent', () => {
  it('builds plays, tasks and the result of each host in order', () => {
    const state = run([
      play,
      task('t1', 'Say hello'),
      result('t1', 'a', 'ok'),
      result('t1', 'b', 'changed'),
      task('t2', 'Write'),
      result('t2', 'a', 'failed', { msg: 'boom' }),
    ])
    expect(state.plays).toHaveLength(1)
    expect(state.plays[0]!.tasks.map((t) => t.name)).toEqual(['Say hello', 'Write'])
    expect(state.plays[0]!.tasks[0]!.results.map((r) => `${r.host}:${r.status}`)).toEqual([
      'a:ok',
      'b:changed',
    ])
    expect(state.plays[0]!.tasks[1]!.results[0]).toMatchObject({ status: 'failed', msg: 'boom' })
  })

  it('puts the diff, which Ansible reports just before the result, on the result of that host', () => {
    const state = run([
      play,
      task('t1', 'Write'),
      ansible({
        type: 'diff',
        taskId: 't1',
        task: 'Write',
        host: 'a',
        diffs: [{ before: 'x', after: 'y' }],
      }),
      result('t1', 'a', 'changed'),
      result('t1', 'b', 'changed'),
    ])
    const [a, b] = state.plays[0]!.tasks[0]!.results
    expect(a!.diffs).toEqual([{ before: 'x', after: 'y' }])
    expect(b!.diffs).toEqual([])
    expect(state.plays[0]!.tasks[0]!.pendingDiffs).toEqual({})
  })

  it('keeps the results of a loop apart by item, and handles a task before any play', () => {
    const state = run([
      task('t1', 'Loop'),
      result('t1', 'a', 'ok', { item: 'alpha' }),
      result('t1', 'a', 'ok', { item: 'beta' }),
    ])
    expect(state.plays[0]!.name).toBe('')
    expect(state.plays[0]!.tasks[0]!.results.map((r) => r.item)).toEqual(['alpha', 'beta'])
  })

  it('ignores a result for a task it does not know', () => {
    const state = run([play, result('missing', 'a', 'ok')])
    expect(state.plays[0]!.tasks).toEqual([])
  })

  it('keeps the host summary and the end of the run', () => {
    const stats = {
      ok: 1,
      changed: 1,
      failures: 0,
      unreachable: 0,
      skipped: 0,
      rescued: 0,
      ignored: 0,
    }
    const state = run([
      play,
      ansible({ type: 'stats', hosts: { a: stats } }),
      { type: 'finished', exitCode: 0, aborted: false, timedOut: false, durationMs: 1200 },
    ])
    expect(state.stats).toEqual({ a: stats })
    expect(state.phase).toBe('finished')
    expect(outcomeOf(state)).toBe('success')
  })

  it.each([
    [{ exitCode: 2, aborted: false, timedOut: false }, 'failed'],
    [{ exitCode: 4, aborted: false, timedOut: false }, 'unreachable'],
    [{ exitCode: null, aborted: true, timedOut: false }, 'aborted'],
    [{ exitCode: null, aborted: false, timedOut: true }, 'timeout'],
  ] as const)('classifies the end %j as %s', (end, expected) => {
    expect(outcomeOf(run([{ type: 'finished', durationMs: 1, ...end }]))).toBe(expected)
  })

  it('reports why a run did not start', () => {
    const state = run([{ type: 'error', reason: 'busy', message: 'x' }])
    expect(state).toMatchObject({ phase: 'error', error: { reason: 'busy' } })
  })
})

describe('the log', () => {
  it('is made from the events, like Ansible prints them, with raw lines in between', () => {
    const state = run([
      play,
      task('t1', 'Say hello'),
      result('t1', 'a', 'ok'),
      { type: 'raw', line: '[WARNING]: something', stream: 'stderr' },
      result('t1', 'b', 'failed', { msg: 'boom' }),
      ansible({
        type: 'diff',
        taskId: 't1',
        task: 'x',
        host: 'a',
        diffs: [{ before: 'old', after: 'new' }],
      }),
    ])
    expect(state.log.join('\n')).toMatch(
      /PLAY \[Event sample\][\s\S]*TASK \[Say hello\][\s\S]*ok: \[a\]\n\[WARNING\]: something\nfatal: \[b\]\n {4}boom\n- old\n\+ new/,
    )
  })

  it('uses the prepared diff of a module when there is one', () => {
    expect(
      formatEvent({
        v: 1,
        type: 'diff',
        task: 't',
        host: 'a',
        diffs: [{ prepared: '--- a\n+++ b\n@@ 1 @@\n-x\n+y' }],
      }),
    ).toEqual(['--- a', '+++ b', '@@ 1 @@', '-x', '+y'])
  })

  it('prints the recap per host', () => {
    const lines = formatEvent({
      v: 1,
      type: 'stats',
      hosts: {
        web: { ok: 3, changed: 1, failures: 0, unreachable: 0, skipped: 2, rescued: 0, ignored: 0 },
      },
    })
    expect(lines.join('\n')).toMatch(
      /PLAY RECAP[\s\S]*web\s*: ok=3 {2}changed=1 {2}unreachable=0 {2}failed=0 {2}skipped=2/,
    )
  })

  it('is cut at a limit, and says so', () => {
    const lines: RunEvent[] = Array.from({ length: MAX_LOG_LINES + 50 }, (_, i) => ({
      type: 'raw' as const,
      line: `line ${i}`,
      stream: 'stdout' as const,
    }))
    const state = run(lines)
    expect(state.log).toHaveLength(MAX_LOG_LINES)
    expect(state.logCut).toBe(true)
  })
})
