import { describe, expect, it } from 'vitest'
import type { HostStatus } from './bridge/events'
import type { RunEvent } from './run'
import { analyzeDrift, hasRealDrift } from './drift'

const task = (taskId: string, name: string, action: string): RunEvent => ({
  type: 'ansible',
  event: {
    v: 1,
    type: 'task-start',
    taskId,
    task: name,
    action,
    path: 'p.yml:3',
    isHandler: false,
  },
})
const result = (
  taskId: string,
  name: string,
  host: string,
  status: HostStatus,
  extra: { ignored?: boolean; result?: Record<string, unknown>; item?: string } = {},
): RunEvent => ({
  type: 'ansible',
  event: {
    v: 1,
    type: 'host-result',
    taskId,
    task: name,
    host,
    status,
    ignored: extra.ignored ?? false,
    ...(extra.item !== undefined && { item: extra.item }),
    result: extra.result ?? {},
  },
})
const diff = (
  taskId: string,
  name: string,
  host: string,
  before: string,
  after: string,
): RunEvent => ({
  type: 'ansible',
  event: { v: 1, type: 'diff', taskId, task: name, host, diffs: [{ before, after }] },
})

describe('analyzeDrift', () => {
  it('finds no drift in a run where nothing would change', () => {
    const events = [task('1', 'Copy', 'ansible.builtin.copy'), result('1', 'Copy', 'web', 'ok')]
    const analysis = analyzeDrift(events)
    expect(analysis).toEqual({ hosts: [], failed: [] })
    expect(hasRealDrift(analysis)).toBe(false)
  })

  it('lists the tasks that would change, per host, with their diff', () => {
    const events = [
      task('1', 'Copy motd', 'ansible.builtin.copy'),
      diff('1', 'Copy motd', 'web-2', 'old\n', 'new\n'),
      result('1', 'Copy motd', 'web-1', 'ok'),
      result('1', 'Copy motd', 'web-2', 'changed'),
    ]
    const analysis = analyzeDrift(events)
    expect(analysis.hosts).toEqual([
      {
        host: 'web-2',
        tasks: [
          {
            task: 'Copy motd',
            action: 'ansible.builtin.copy',
            path: 'p.yml:3',
            diff: '-old\n+new',
            alwaysChanged: false,
          },
        ],
      },
    ])
    expect(hasRealDrift(analysis)).toBe(true)
  })

  it('puts a diff together with the right host and task even when tasks share a name', () => {
    const events = [
      task('1', 'Same', 'ansible.builtin.copy'),
      diff('1', 'Same', 'a', '', 'x\n'),
      result('1', 'Same', 'a', 'changed'),
      task('2', 'Same', 'ansible.builtin.copy'),
      result('2', 'Same', 'a', 'changed'),
    ]
    const [host] = analyzeDrift(events).hosts
    expect(host!.tasks.map((t) => t.diff)).toEqual(['+x', undefined])
  })

  it('marks command and shell that say changed without changed_when', () => {
    const events = [
      task('1', 'Run it', 'ansible.builtin.command'),
      result('1', 'Run it', 'web', 'changed', { result: { cmd: ['true'], rc: 0 } }),
      task('2', 'Run it right', 'ansible.builtin.shell'),
      result('2', 'Run it right', 'web', 'changed', { result: { changed_when_result: true } }),
    ]
    const analysis = analyzeDrift(events)
    expect(analysis.hosts[0]!.tasks.map((t) => t.alwaysChanged)).toEqual([true, false])
    expect(hasRealDrift(analysis)).toBe(true)
    expect(
      hasRealDrift({ hosts: [{ host: 'w', tasks: [analysis.hosts[0]!.tasks[0]!] }], failed: [] }),
    ).toBe(false)
  })

  it('reports hosts that failed or could not be reached, but not an ignored failure', () => {
    const events = [
      task('1', 'A', 'ansible.builtin.ping'),
      result('1', 'A', 'down', 'unreachable'),
      result('1', 'A', 'broken', 'failed'),
      result('1', 'A', 'fine', 'failed', { ignored: true }),
    ]
    expect(analyzeDrift(events).failed.sort()).toEqual(['broken', 'down'])
  })

  it('names the loop item', () => {
    const events = [
      task('1', 'Files', 'ansible.builtin.copy'),
      result('1', 'Files', 'web', 'changed', { item: 'a.conf' }),
    ]
    expect(analyzeDrift(events).hosts[0]!.tasks[0]!.task).toBe('Files (a.conf)')
  })
})
