import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, GitCompare, Trash2 } from 'lucide-react'
import { runOutcomes, type RunOutcome, type RunRecord } from '@shared/history'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/utils'
import { useHistoryStore } from '@renderer/stores/history-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { LiveView } from './run-panel'

const OUTCOME_COLOR: Record<RunOutcome, string> = {
  ok: 'text-green-600 dark:text-green-400',
  failed: 'text-destructive',
  unreachable: 'text-destructive',
  aborted: 'text-muted-foreground',
  running: 'text-primary',
}

const selectClass =
  'h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60'

function when(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
}

function Filters() {
  const { t } = useTranslation()
  const list = useHistoryStore((state) => state.list)
  const filter = useHistoryStore((state) => state.filter)
  const setFilter = useHistoryStore((state) => state.setFilter)
  const change = (patch: Partial<typeof filter>) => void setFilter({ ...filter, ...patch })
  return (
    <div
      className="flex flex-wrap items-center gap-2 border-b px-3 py-2"
      data-testid="history-filters"
    >
      <select
        aria-label={t('history.filter.playbook')}
        className={selectClass}
        value={filter.playbook ?? ''}
        onChange={(event) => change({ playbook: event.target.value || undefined })}
        data-testid="history-filter-playbook"
      >
        <option value="">{t('history.filter.anyPlaybook')}</option>
        {list?.playbooks.map((playbook) => (
          <option key={playbook} value={playbook}>
            {playbook}
          </option>
        ))}
      </select>
      <select
        aria-label={t('history.filter.host')}
        className={selectClass}
        value={filter.host ?? ''}
        onChange={(event) => change({ host: event.target.value || undefined })}
        data-testid="history-filter-host"
      >
        <option value="">{t('history.filter.anyHost')}</option>
        {list?.hosts.map((host) => (
          <option key={host} value={host}>
            {host}
          </option>
        ))}
      </select>
      <select
        aria-label={t('history.filter.outcome')}
        className={selectClass}
        value={filter.outcome ?? ''}
        onChange={(event) =>
          change({ outcome: (event.target.value || undefined) as RunOutcome | undefined })
        }
        data-testid="history-filter-outcome"
      >
        <option value="">{t('history.filter.anyOutcome')}</option>
        {runOutcomes.map((outcome) => (
          <option key={outcome} value={outcome}>
            {t(`history.outcome.${outcome}`)}
          </option>
        ))}
      </select>
      <select
        aria-label={t('history.filter.mode')}
        className={selectClass}
        value={filter.mode ?? ''}
        onChange={(event) =>
          change({ mode: (event.target.value || undefined) as 'check' | 'run' | undefined })
        }
        data-testid="history-filter-mode"
      >
        <option value="">{t('history.filter.anyMode')}</option>
        <option value="check">{t('run.form.check')}</option>
        <option value="run">{t('run.form.run')}</option>
      </select>
      <select
        aria-label={t('history.filter.period')}
        className={selectClass}
        value={filter.from === undefined ? '' : String(filter.from)}
        onChange={(event) =>
          change({ from: undefined, to: undefined, ...period(event.target.value) })
        }
        data-testid="history-filter-period"
      >
        <option value="">{t('history.filter.anyTime')}</option>
        <option value="1">{t('history.filter.today')}</option>
        <option value="7">{t('history.filter.week')}</option>
        <option value="30">{t('history.filter.month')}</option>
      </select>
    </div>
  )
}

/** "Last N days" as a filter; the select keeps N, the filter holds the start time. */
function period(days: string): { from?: number } {
  const n = Number(days)
  if (!n) return {}
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  return { from: start.getTime() - (n - 1) * 24 * 3600_000 }
}

function Row({ run }: { run: RunRecord }) {
  const { t } = useTranslation()
  const ticked = useHistoryStore((state) => state.ticked.includes(run.id))
  const tick = useHistoryStore((state) => state.tick)
  const open = useHistoryStore((state) => state.open)
  return (
    <tr className="border-b hover:bg-accent/40" data-testid="history-row" data-run={run.id}>
      <td className="px-3 py-1.5">
        <input
          type="checkbox"
          checked={ticked}
          onChange={() => tick(run.id)}
          aria-label={t('history.tick', { playbook: run.playbook })}
          data-testid="history-tick"
        />
      </td>
      <td className="px-2 py-1.5 whitespace-nowrap">{when(run.started)}</td>
      <td className="px-2 py-1.5">
        <button
          type="button"
          className="font-medium underline-offset-2 hover:underline focus-visible:underline"
          onClick={() => void open(run.id)}
          data-testid="history-open"
        >
          {run.playbook}
        </button>
        {run.limit && <span className="ml-1 text-muted-foreground">({run.limit})</span>}
      </td>
      <td className="px-2 py-1.5">
        {run.kind === 'drift'
          ? t('history.driftKind')
          : t(run.mode === 'check' ? 'run.form.check' : 'run.form.run')}
      </td>
      <td className={cn('px-2 py-1.5', OUTCOME_COLOR[run.outcome])} data-testid="history-outcome">
        {t(`history.outcome.${run.outcome}`)}
      </td>
      <td className="px-2 py-1.5 whitespace-nowrap text-muted-foreground">
        {run.durationMs === undefined ? '' : `${Math.round(run.durationMs / 1000)} s`}
      </td>
      <td
        className="px-2 py-1.5 font-mono text-xs text-muted-foreground"
        data-testid="history-commit"
      >
        {run.gitCommit ? `${run.gitCommit.slice(0, 7)}${run.gitDirty ? '*' : ''}` : ''}
      </td>
      <td className="px-2 py-1.5 text-muted-foreground">{run.hosts.length}</td>
    </tr>
  )
}

function List() {
  const { t } = useTranslation()
  const list = useHistoryStore((state) => state.list)
  const loading = useHistoryStore((state) => state.loading)
  const failed = useHistoryStore((state) => state.failed)
  const ticked = useHistoryStore((state) => state.ticked)
  const compare = useHistoryStore((state) => state.compare)
  return (
    <>
      <Filters />
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={ticked.length !== 2}
          onClick={() => void compare()}
          data-testid="history-compare"
        >
          <GitCompare aria-hidden />
          {t('history.compare')}
        </Button>
        <span className="text-xs text-muted-foreground">{t('history.compareHint')}</span>
        {loading && <Busy label="" />}
      </div>
      {failed && (
        <p role="alert" className="px-3 py-2 text-sm text-destructive">
          {t('history.failed')}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {list && list.runs.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground" data-testid="history-empty">
            {t('history.empty')}
          </p>
        ) : (
          <table className="w-full text-sm" data-testid="history-list">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-8 px-3 py-1" />
                <th className="px-2 py-1">{t('history.col.started')}</th>
                <th className="px-2 py-1">{t('history.col.playbook')}</th>
                <th className="px-2 py-1">{t('history.col.mode')}</th>
                <th className="px-2 py-1">{t('history.col.outcome')}</th>
                <th className="px-2 py-1">{t('history.col.duration')}</th>
                <th className="px-2 py-1">{t('history.col.commit')}</th>
                <th className="px-2 py-1">{t('history.col.hosts')}</th>
              </tr>
            </thead>
            <tbody>
              {list?.runs.map((run) => (
                <Row key={run.id} run={run} />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

function Detail() {
  const { t } = useTranslation()
  const opened = useHistoryStore((state) => state.opened)
  const close = useHistoryStore((state) => state.close)
  const remove = useHistoryStore((state) => state.remove)
  if (!opened) return null
  const { record } = opened
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="history-detail">
      <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2 text-sm">
        <Button size="sm" variant="ghost" onClick={close} data-testid="history-back">
          <ArrowLeft aria-hidden />
          {t('history.back')}
        </Button>
        <span className="mr-auto text-muted-foreground">
          {when(record.started)}
          {record.gitCommit && (
            <>
              {' · '}
              <span className="font-mono" data-testid="history-detail-commit">
                {record.gitCommit.slice(0, 7)}
                {record.gitDirty ? '*' : ''}
              </span>
            </>
          )}
          {record.inventory && ` · ${record.inventory}`}
          {record.tags.length > 0 && ` · tags: ${record.tags.join(', ')}`}
          {record.extraVarNames.length > 0 &&
            ` · ${t('history.extraVars')}: ${record.extraVarNames.join(', ')}`}
          {record.truncated && ` · ${t('history.truncated')}`}
        </span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (window.confirm(t('history.removeConfirm'))) void remove(record.id)
          }}
          data-testid="history-remove"
        >
          <Trash2 aria-hidden />
          {t('history.remove')}
        </Button>
      </div>
      <LiveView run={opened.state} readOnly />
    </div>
  )
}

function Comparison() {
  const { t } = useTranslation()
  const comparison = useHistoryStore((state) => state.comparison)
  const close = useHistoryStore((state) => state.closeComparison)
  if (!comparison) return null
  const { a, b, differences } = comparison
  const label = (run: RunRecord) =>
    `${when(run.started)}${run.gitCommit ? ` (${run.gitCommit.slice(0, 7)})` : ''}`
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="history-comparison">
      <div className="flex items-center gap-3 border-b px-3 py-2 text-sm">
        <Button size="sm" variant="ghost" onClick={close} data-testid="history-back">
          <ArrowLeft aria-hidden />
          {t('history.back')}
        </Button>
        <span className="text-muted-foreground">{a.playbook}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {differences.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground" data-testid="history-no-differences">
            {t('history.noDifferences')}
          </p>
        ) : (
          <table className="w-full text-sm" data-testid="history-differences">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-3 py-1">{t('history.diff.task')}</th>
                <th className="px-2 py-1">{t('history.diff.host')}</th>
                <th className="px-2 py-1">{label(a)}</th>
                <th className="px-2 py-1">{label(b)}</th>
              </tr>
            </thead>
            <tbody>
              {differences.map((difference, index) => (
                <tr key={index} className="border-b" data-testid="history-difference">
                  <td className="px-3 py-1.5">
                    {difference.task}
                    {difference.item && (
                      <span className="ml-1 text-muted-foreground">({difference.item})</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5">{difference.host}</td>
                  <td className="px-2 py-1.5" data-side="a">
                    {difference.a ?? '–'}
                  </td>
                  <td className="px-2 py-1.5" data-side="b">
                    {difference.b ?? '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

/** The History tab of the Run area: the runs of this project, filtered, one at a time, or two compared. */
export function HistoryPanel() {
  const path = useProjectStore((state) => state.project?.path)
  const load = useHistoryStore((state) => state.load)
  const reset = useHistoryStore((state) => state.reset)
  const opened = useHistoryStore((state) => state.opened)
  const comparison = useHistoryStore((state) => state.comparison)
  // A run that ends while the tab is open shows up when the tab is next opened.
  useEffect(() => {
    reset()
    void load()
  }, [path, load, reset])
  if (opened) return <Detail />
  if (comparison) return <Comparison />
  return <List />
}
