import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { HostStatus } from '@shared/bridge/events'
import type { HostResult, RunState, TaskView } from '@renderer/stores/run-model'
import { TaskHostMatrix } from './task-host-matrix'

const result = (host: string, status: HostStatus): HostResult => ({
  host,
  status,
  ignored: false,
  result: {},
  diffs: [],
})
const task = (id: string, name: string, results: HostResult[]): TaskView => ({
  id,
  name,
  isHandler: false,
  results,
  pendingDiffs: {},
})
const run = (mode: 'check' | 'run', tasks: TaskView[]): RunState =>
  ({
    phase: 'finished',
    options: { playbook: 'site.yml', mode },
    startedAt: 0,
    plays: [{ name: 'Play', tasks }],
    stats: undefined,
    log: [],
    logCut: false,
  }) as unknown as RunState

describe('TaskHostMatrix', () => {
  const tasks = [
    task('1', 'Install', [result('web01', 'ok'), result('web02', 'changed')]),
    task('2', 'Certificate', [result('web01', 'ok'), result('web02', 'failed')]),
    task('3', 'Page', [result('web01', 'skipped')]),
  ]

  it('has a row per task, a column per server, and counts every outcome', () => {
    render(<TaskHostMatrix run={run('check', tasks)} />)
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      '',
      'web01',
      'web02',
    ])
    expect(screen.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual([
      'Install',
      'Certificate',
      'Page',
    ])
    expect(screen.getByTestId('matrix-count-ok')).toHaveTextContent('2')
    expect(screen.getByTestId('matrix-count-changed')).toHaveTextContent('würde ändern 1')
    expect(screen.getByTestId('matrix-count-failed')).toHaveTextContent('1')
    expect(screen.getByTestId('matrix-count-skipped')).toHaveTextContent('1')
  })

  it('shows a dash where a server has no result, and says "geändert" after a real run', () => {
    render(<TaskHostMatrix run={run('run', tasks)} />)
    expect(screen.getByTestId('matrix-count-changed')).toHaveTextContent('geändert 1')
    expect(
      screen.getAllByRole('cell').filter((cell) => cell.dataset['cell'] === 'none'),
    ).toHaveLength(1)
  })

  it('counts an unreachable server as failed, and the worst result of a loop', () => {
    render(
      <TaskHostMatrix
        run={run('run', [task('1', 'Loop', [result('a', 'ok'), result('a', 'unreachable')])])}
      />,
    )
    expect(screen.getByTestId('matrix-count-failed')).toHaveTextContent('1')
    expect(screen.getByTestId('matrix-count-ok')).toHaveTextContent('0')
  })

  it('puts a play that Ansible repeats per batch (serial) into the same rows', () => {
    const batch = (host: string): TaskView[] => [
      task(`a-${host}`, 'Facts', [result(host, 'ok')]),
      task(`b-${host}`, 'Restart', [result(host, 'changed')]),
    ]
    const serial = {
      ...run('check', []),
      plays: [
        { name: 'Server', tasks: batch('web01') },
        { name: 'Server', tasks: batch('web02') },
      ],
    } as unknown as RunState
    render(<TaskHostMatrix run={serial} />)
    expect(screen.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual([
      'Facts',
      'Restart',
    ])
    expect(
      screen.getAllByRole('cell').filter((cell) => cell.dataset['cell'] === 'none'),
    ).toHaveLength(0)
  })

  it('shows nothing before the first task', () => {
    const { container } = render(<TaskHostMatrix run={run('check', [])} />)
    expect(container).toBeEmptyDOMElement()
  })
})
