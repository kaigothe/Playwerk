import { useTranslation } from 'react-i18next'
import type { HostStatus } from '@shared/bridge/events'
import { cn } from '@renderer/lib/utils'
import type { HostResult, RunState } from '@renderer/stores/run-model'

/** What a cell shows: the four outcomes of the mockup; unreachable counts as failed. */
type Cell = 'ok' | 'changed' | 'failed' | 'skipped'

const cellOf: Record<HostStatus, Cell> = {
  ok: 'ok',
  changed: 'changed',
  failed: 'failed',
  unreachable: 'failed',
  skipped: 'skipped',
}

/** The worst outcome wins when a host has several results for one task (a loop). */
const rank: Record<Cell, number> = { failed: 3, changed: 2, ok: 1, skipped: 0 }

const style: Record<Cell, string> = {
  ok: 'bg-success/15 text-success',
  changed: 'bg-warning/15 text-warning',
  failed: 'bg-destructive/15 text-destructive',
  skipped: 'bg-muted text-muted-foreground',
}

const legend: Cell[] = ['ok', 'changed', 'failed', 'skipped']

function worst(results: HostResult[]): Cell | undefined {
  let found: Cell | undefined
  for (const result of results) {
    const cell = cellOf[result.status]
    if (found === undefined || rank[cell] > rank[found]) found = cell
  }
  return found
}

interface Row {
  id: string
  name: string
  results: HostResult[]
}

/**
 * One row per task. Ansible repeats a play (and so its tasks) for every batch of `serial`, and a
 * play name can appear twice: the same task of the same play then lands in one row, not in a new
 * one per batch. Tasks that share a name inside one run of a play stay apart (nth occurrence).
 */
function rowsOf(run: RunState): Row[] {
  const rows = new Map<string, Row>()
  for (const play of run.plays) {
    const seen = new Map<string, number>()
    for (const task of play.tasks) {
      const nth = seen.get(task.name) ?? 0
      seen.set(task.name, nth + 1)
      const key = `${play.name}\u0000${task.isHandler ? 'h' : 't'}\u0000${task.name}\u0000${nth}`
      const row = rows.get(key)
      if (row) row.results.push(...task.results)
      else rows.set(key, { id: task.id, name: task.name, results: [...task.results] })
    }
  }
  return [...rows.values()]
}

/**
 * Task × host at a glance, as in the mockup: one row per task, one column per server, and the
 * count of each outcome above. A cell that has no result yet shows a dash.
 */
export function TaskHostMatrix({ run }: { run: RunState }) {
  const { t } = useTranslation()
  const tasks = rowsOf(run)
  if (tasks.length === 0) return null

  const hosts: string[] = []
  for (const task of tasks) {
    for (const result of task.results) if (!hosts.includes(result.host)) hosts.push(result.host)
  }
  if (hosts.length === 0) return null

  const grid = tasks.map((task) =>
    hosts.map((host) => worst(task.results.filter((result) => result.host === host))),
  )
  const counts: Record<Cell, number> = { ok: 0, changed: 0, failed: 0, skipped: 0 }
  for (const row of grid) for (const cell of row) if (cell) counts[cell] += 1
  const label = (cell: Cell) =>
    cell === 'changed' && run.options.mode === 'check'
      ? t('run.matrix.wouldChange')
      : t(`run.matrix.${cell}`)

  return (
    <section className="flex flex-col gap-2.5 px-5 py-4" data-testid="run-matrix">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h3 className="text-[15px] font-semibold">{t('run.matrix.title')}</h3>
        {legend.map((cell) => (
          <span
            key={cell}
            className={cn('text-xs', style[cell].split(' ')[1])}
            data-testid={`matrix-count-${cell}`}
          >
            ■ {label(cell)} {counts[cell]}
          </span>
        ))}
      </div>
      <div
        className="grid gap-1 text-xs"
        style={{
          gridTemplateColumns: `minmax(0, 1fr) repeat(${hosts.length}, minmax(84px, 120px))`,
        }}
        role="table"
        aria-label={t('run.matrix.title')}
      >
        <span role="row" className="contents">
          <span role="columnheader" />
          {hosts.map((host) => (
            <b key={host} role="columnheader" className="truncate text-center" title={host}>
              {host}
            </b>
          ))}
        </span>
        {tasks.map((task, row) => (
          <span key={task.id} role="row" className="contents">
            <span role="rowheader" className="truncate py-1.5" title={task.name}>
              {task.name}
            </span>
            {hosts.map((host, column) => {
              const cell = grid[row]?.[column]
              return (
                <span
                  key={host}
                  role="cell"
                  data-cell={cell ?? 'none'}
                  className={cn(
                    'truncate rounded px-1 text-center leading-[28px]',
                    cell ? style[cell] : 'bg-card text-muted-foreground',
                  )}
                >
                  {cell ? label(cell) : '…'}
                </span>
              )
            })}
          </span>
        ))}
      </div>
    </section>
  )
}
