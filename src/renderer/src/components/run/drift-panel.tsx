import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  CircleCheck,
  CircleHelp,
  CircleSlash,
  Play,
  Plus,
  Trash2,
} from 'lucide-react'
import { hasRealDrift, type DriftCheckState, type DriftStatus } from '@shared/drift'
import { DRIFT_INTERVAL_DEFAULT_MINUTES, MAX_DRIFT_CHECKS, type DriftCheck } from '@shared/project'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/utils'
import { useDriftStore } from '@renderer/stores/drift-store'
import { useHistoryStore } from '@renderer/stores/history-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useProjectPlaybooks } from '@renderer/hooks/use-project-playbooks'
import { useRunRequest } from './use-run-request'

const INTERVALS = [15, 60, 360, 1440, 10_080]
const EVERY = {
  15: 'drift.every15',
  60: 'drift.every60',
  360: 'drift.every360',
  1440: 'drift.every1440',
  10080: 'drift.every10080',
} as const

const STATUS_STYLE: Record<DriftStatus, { icon: typeof CircleCheck; color: string }> = {
  ok: { icon: CircleCheck, color: 'text-green-600 dark:text-green-400' },
  drift: { icon: AlertTriangle, color: 'text-amber-600 dark:text-amber-400' },
  failed: { icon: CircleSlash, color: 'text-destructive' },
  skipped: { icon: CircleHelp, color: 'text-muted-foreground' },
  never: { icon: CircleHelp, color: 'text-muted-foreground' },
}

const field =
  'h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60'

function when(ms: number | undefined): string {
  return ms === undefined
    ? ''
    : new Date(ms).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
}

function CheckCard({
  entry,
  index,
  checks,
  interval,
}: {
  entry: DriftCheckState
  index: number
  checks: DriftCheck[]
  interval: number
}) {
  const { t } = useTranslation()
  const checkNow = useDriftStore((state) => state.checkNow)
  const save = useDriftStore((state) => state.save)
  const requestRun = useRunRequest()
  const setTab = useNavigationStore((state) => state.setRunTab)
  const openRun = useHistoryStore((state) => state.open)
  const { icon: Icon, color } = STATUS_STYLE[entry.status]
  const drifted =
    entry.analysis?.hosts.filter((host) => host.tasks.some((task) => !task.alwaysChanged)) ?? []
  const possibly = entry.onlyAlwaysChanged

  const align = () => {
    const hosts = drifted.map((host) => host.host)
    setTab('run')
    void requestRun({
      playbook: entry.check.playbook,
      source: entry.check.inventory,
      limit: entry.check.limit && hosts.length === 0 ? entry.check.limit : hosts.join(','),
      tags: [],
      skipTags: [],
      mode: 'run',
      diff: true,
      become: false,
      extraVars: {},
      verbosity: 0,
    })
  }

  return (
    <section className="border-b" data-testid="drift-check" data-status={entry.status}>
      <div className="flex flex-wrap items-center gap-3 px-3 py-2">
        <Icon className={cn('size-4', color)} aria-hidden />
        <p className="mr-auto text-sm">
          <span className="font-medium">{entry.check.playbook}</span>
          {entry.check.limit && (
            <span className="ml-1 text-muted-foreground">({entry.check.limit})</span>
          )}
          <span className={cn('ml-2', color)} data-testid="drift-status" data-status={entry.status}>
            {t(`drift.status.${entry.status}`)}
          </span>
          {entry.at !== undefined && (
            <span className="ml-2 text-xs text-muted-foreground">{when(entry.at)}</span>
          )}
          {entry.nextAt !== undefined && !entry.running && (
            <span className="ml-2 text-xs text-muted-foreground">
              {t('drift.next', { at: when(entry.nextAt) })}
            </span>
          )}
        </p>
        {entry.running && <Busy label={t('drift.running')} />}
        {drifted.length > 0 && !entry.running && (
          <Button size="sm" onClick={align} data-testid="drift-align">
            <Play aria-hidden />
            {t('drift.align')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={entry.running}
          onClick={() => void checkNow(index)}
          data-testid="drift-check-now"
        >
          {t('drift.checkOne')}
        </Button>
        {entry.runId !== undefined && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setTab('history')
              void openRun(entry.runId!)
            }}
            data-testid="drift-open-run"
          >
            {t('drift.openRun')}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('drift.remove')}
          onClick={() =>
            void save(
              checks.filter((_, other) => other !== index),
              interval,
            )
          }
          data-testid="drift-remove"
        >
          <Trash2 aria-hidden />
        </Button>
      </div>

      {entry.skipped && (
        <p className="px-3 pb-2 text-sm text-muted-foreground" data-testid="drift-skipped">
          {t(`drift.skipped.${entry.skipped}`)}
        </p>
      )}
      {entry.analysis && entry.analysis.failed.length > 0 && (
        <p className="px-3 pb-2 text-sm text-destructive" data-testid="drift-failed-hosts">
          {t('drift.failedHosts', { hosts: entry.analysis.failed.join(', ') })}
        </p>
      )}
      {possibly && (
        <p className="px-3 pb-2 text-sm text-muted-foreground" data-testid="drift-only-always">
          {t('drift.onlyAlways')}
        </p>
      )}

      {entry.analysis?.hosts.map((host) => (
        <details key={host.host} className="border-t px-3 py-1.5" data-testid="drift-host" open>
          <summary className="cursor-pointer text-sm font-medium">
            {host.host}
            <span className="ml-2 font-normal text-muted-foreground">
              {t('drift.tasks', { count: host.tasks.length })}
            </span>
          </summary>
          <ul className="mt-1 flex flex-col gap-1.5">
            {host.tasks.map((task, taskIndex) => (
              <li key={taskIndex} className="text-sm" data-testid="drift-task">
                <span>{task.task}</span>
                {task.path && (
                  <span className="ml-2 text-xs text-muted-foreground">{task.path}</span>
                )}
                {task.alwaysChanged && (
                  <span
                    className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
                    title={t('drift.alwaysHint')}
                    data-testid="drift-always"
                  >
                    {t('drift.always')}
                  </span>
                )}
                {task.diff && (
                  <pre
                    className="mt-1 max-h-60 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
                    data-testid="drift-diff"
                  >
                    {task.diff}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </section>
  )
}

function AddCheck({ checks, interval }: { checks: DriftCheck[]; interval: number }) {
  const { t } = useTranslation()
  const playbooks = useProjectPlaybooks()
  const save = useDriftStore((state) => state.save)
  const [playbook, setPlaybook] = useState('')
  const [limit, setLimit] = useState('')
  const chosen = playbook || playbooks[0] || ''
  return (
    <form
      className="flex flex-wrap items-end gap-2 border-b px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!chosen || checks.length >= MAX_DRIFT_CHECKS) return
        void save(
          [...checks, { playbook: chosen, ...(limit.trim() && { limit: limit.trim() }) }],
          interval,
        )
        setLimit('')
      }}
      data-testid="drift-add"
    >
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t('drift.playbook')}
        <select
          className={field}
          value={chosen}
          onChange={(event) => setPlaybook(event.target.value)}
          data-testid="drift-add-playbook"
        >
          {playbooks.map((entry) => (
            <option key={entry} value={entry}>
              {entry}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t('drift.limit')}
        <input
          className={cn(field, 'w-48')}
          value={limit}
          placeholder={t('drift.limitPlaceholder')}
          onChange={(event) => setLimit(event.target.value)}
          data-testid="drift-add-limit"
        />
      </label>
      <Button size="sm" type="submit" disabled={!chosen} data-testid="drift-add-submit">
        <Plus aria-hidden />
        {t('drift.add')}
      </Button>
    </form>
  )
}

/** The Drift tab of the Run area: regular checks whether the servers still match the repository. */
export function DriftPanel() {
  const { t } = useTranslation()
  const path = useProjectStore((state) => state.project?.path)
  const config = useProjectStore((state) =>
    state.project?.config.status === 'ok' ? state.project.config.config.drift : undefined,
  )
  const { state, failed, refused, load, checkNow, save, reset } = useDriftStore()
  const checks = config?.checks ?? []
  const interval = config?.intervalMinutes ?? DRIFT_INTERVAL_DEFAULT_MINUTES
  const running = state?.checks.some((entry) => entry.running) ?? false

  useEffect(() => {
    reset()
    void load()
  }, [path, config, load, reset])
  // While a check runs, its state is asked for every two seconds.
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => void load(), 2000)
    return () => clearInterval(timer)
  }, [running, load])

  const drifted =
    state?.checks.filter((entry) => entry.analysis && hasRealDrift(entry.analysis)).length ?? 0

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="drift-panel">
      <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2">
        <p className="mr-auto text-sm text-muted-foreground">{t('drift.intro')}</p>
        <label className="flex items-center gap-2 text-sm">
          {t('drift.interval')}
          <select
            className={field}
            value={INTERVALS.includes(interval) ? interval : ''}
            onChange={(event) => void save(checks, Number(event.target.value))}
            data-testid="drift-interval"
          >
            {!INTERVALS.includes(interval) && <option value="">{interval} min</option>}
            {INTERVALS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {t(EVERY[minutes as keyof typeof EVERY])}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="sm"
          variant="outline"
          disabled={checks.length === 0 || running}
          onClick={() => void checkNow()}
          data-testid="drift-check-all"
        >
          {t('drift.checkAll')}
        </Button>
      </div>
      {state && !state.open && (
        <p
          className="border-b px-3 py-1.5 text-xs text-muted-foreground"
          data-testid="drift-paused"
        >
          {t('drift.paused')}
        </p>
      )}
      {refused && refused !== 'no-checks' && (
        <p
          role="alert"
          className="border-b px-3 py-2 text-sm text-destructive"
          data-testid="drift-refused"
        >
          {t(`drift.refused.${refused}`)}
        </p>
      )}
      {failed && (
        <p role="alert" className="border-b px-3 py-2 text-sm text-destructive">
          {t('drift.failed')}
        </p>
      )}
      <AddCheck checks={checks} interval={interval} />
      <div className="min-h-0 flex-1 overflow-auto">
        {checks.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground" data-testid="drift-empty">
            {t('drift.empty')}
          </p>
        ) : (
          <>
            <p className="border-b px-3 py-1.5 text-sm" data-testid="drift-summary">
              {drifted > 0 ? t('drift.summaryDrift', { count: drifted }) : t('drift.summaryOk')}
            </p>
            {state?.checks.map((entry, index) => (
              <CheckCard
                key={`${entry.check.playbook}|${entry.check.limit ?? ''}|${index}`}
                entry={entry}
                index={index}
                checks={checks}
                interval={interval}
              />
            ))}
          </>
        )}
      </div>
    </div>
  )
}
