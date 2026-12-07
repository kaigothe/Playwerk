import { describe, expect, it } from 'vitest'
import type { HostStatus } from './bridge/events'
import type { RunEvent } from './run'
import { compareRuns } from './history-compare'

const result = (
  task: string,
  host: string,
  status: HostStatus,
  extra: { item?: string; ignored?: boolean } = {},
): RunEvent => ({
  type: 'ansible',
  event: {
    v: 1,
    type: 'host-result',
    task,
    host,
    status,
    ignored: extra.ignored ?? false,
    ...(extra.item !== undefined && { item: extra.item }),
    result: {},
  },
})

describe('compareRuns', () => {
  it('reports nothing for two equal runs', () => {
    const run = [result('A', 'h1', 'ok'), result('A', 'h2', 'changed')]
    expect(compareRuns(run, run)).toEqual([])
  })

  it('reports the tasks and hosts that came out differently', () => {
    const a = [result('A', 'h1', 'ok'), result('A', 'h2', 'ok'), result('B', 'h1', 'changed')]
    const b = [result('A', 'h1', 'ok'), result('A', 'h2', 'failed'), result('B', 'h1', 'changed')]
    expect(compareRuns(a, b)).toEqual([
      { task: 'A', host: 'h2', item: undefined, a: 'ok', b: 'failed' },
    ])
  })

  it('reports what ran in only one of the runs', () => {
    const a = [result('A', 'h1', 'ok')]
    const b = [result('A', 'h1', 'ok'), result('A', 'h2', 'ok')]
    expect(compareRuns(a, b)).toEqual([
      { task: 'A', host: 'h2', item: undefined, a: undefined, b: 'ok' },
    ])
    expect(compareRuns(b, a)).toEqual([
      { task: 'A', host: 'h2', item: undefined, a: 'ok', b: undefined },
    ])
  })

  it('tells loop items and a task name used twice apart', () => {
    const a = [
      result('Loop', 'h', 'ok', { item: 'x' }),
      result('Loop', 'h', 'ok', { item: 'y' }),
      result('Same', 'h', 'ok'),
      result('Same', 'h', 'changed'),
    ]
    const b = [
      result('Loop', 'h', 'ok', { item: 'x' }),
      result('Loop', 'h', 'failed', { item: 'y' }),
      result('Same', 'h', 'ok'),
      result('Same', 'h', 'ok'),
    ]
    expect(compareRuns(a, b)).toEqual([
      { task: 'Loop', host: 'h', item: 'y', a: 'ok', b: 'failed' },
      { task: 'Same', host: 'h', item: undefined, a: 'changed', b: 'ok' },
    ])
  })

  it('tells a failure that was ignored from one that was not', () => {
    const a = [result('A', 'h', 'failed', { ignored: true })]
    const b = [result('A', 'h', 'failed')]
    expect(compareRuns(a, b)).toHaveLength(1)
  })
})
