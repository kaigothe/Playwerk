import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CircleAlert,
  CircleCheck,
  CircleX,
  Copy,
  Play,
  SkipForward,
  Square,
  WifiOff,
} from 'lucide-react'
import type { HostStatus } from '@shared/bridge/events'
import { environmentOfHost, hostsOfPattern } from '@shared/environments'
import { classifyFailure } from '@shared/failure'
import type { InventoryModel } from '@shared/inventory'
import type { RunOptions } from '@shared/run'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { unwrap } from '@renderer/lib/ipc'
import { cn } from '@renderer/lib/utils'
import {
  outcomeOf,
  type HostResult,
  type RunState,
  type TaskView,
} from '@renderer/stores/run-model'
import { EnvironmentBadge } from '@renderer/components/environments/environment-badge'
import { useProjectEnvironments } from '@renderer/hooks/use-environments'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useRunStore } from '@renderer/stores/run-store'
import { ProtectedRunDialog } from './run-request'
import { TaskHostMatrix } from './task-host-matrix'
import { useRunRequest } from './use-run-request'

const field =
  'rounded-md border bg-background px-2.5 py-1.5 text-[13px] text-foreground outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60'
const fieldLabel = 'flex flex-col gap-1 text-xs text-muted-foreground'

/** Playbooks of the project: at the top and in `playbooks/`, as the explorer shows them. */
function useProjectPlaybooks(): string[] {
  const path = useProjectStore((state) => state.project?.path)
  const [playbooks, setPlaybooks] = useState<string[]>([])
  useEffect(() => {
    if (!path) return
    let current = true
    void Promise.all(
      ['', 'playbooks'].map((dir) =>
        unwrap(window.playwerk.workspace.list({ dir })).then(
          (listing) =>
            listing.entries.filter((entry) => entry.kind === 'playbook').map((entry) => entry.path),
          () => [] as string[],
        ),
      ),
    ).then((lists) => current && setPlaybooks([...new Set(lists.flat())].sort()))
    return () => {
      current = false
    }
  }, [path])
  return playbooks
}

function parseExtraVars(text: string): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const at = line.indexOf('=')
    if (at > 0) vars[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return vars
}

function StartForm({ previous }: { previous: RunOptions | undefined }) {
  const { t } = useTranslation()
  const requestRun = useRunRequest()
  const playbooks = useProjectPlaybooks()

  const [playbook, setPlaybook] = useState(previous?.playbook ?? '')
  const [sources, setSources] = useState<string[]>([])
  const [source, setSource] = useState(previous?.source ?? '')
  const [model, setModel] = useState<InventoryModel>()
  // The server or group is one value for the header and this form, so it lives in the store.
  const limit = useNavigationStore((state) => state.target)
  const setLimit = useNavigationStore((state) => state.setTarget)
  const requestedMode = useNavigationStore((state) => state.requestedMode)
  const clearRequestedMode = useNavigationStore((state) => state.clearRequestedMode)
  const [tags, setTags] = useState<string[]>(previous?.tags ?? [])
  const [available, setAvailable] = useState<string[]>([])
  const [mode, setMode] = useState<'check' | 'run'>(requestedMode ?? previous?.mode ?? 'check')
  const [diff, setDiff] = useState(previous?.diff ?? false)
  const [become, setBecome] = useState(previous?.become ?? false)
  const [verbosity, setVerbosity] = useState(previous?.verbosity ?? 0)
  const [extra, setExtra] = useState(
    previous
      ? Object.entries(previous.extraVars)
          .map(([k, v]) => `${k}=${v}`)
          .join('\n')
      : '',
  )
  const chosen = playbook !== '' ? playbook : (playbooks[0] ?? '')
  const environments = useProjectEnvironments()
  const setDraftLimit = useRunStore((state) => state.setDraftLimit)
  // The limit of the previous run is offered again, unless the header already chose a server.
  useEffect(() => {
    if (previous?.limit && useNavigationStore.getState().target === '') setLimit(previous.limit)
  }, [previous, setLimit])
  // A header button asked for a check or a run: take it over once.
  if (requestedMode && requestedMode !== mode) setMode(requestedMode)
  useEffect(() => {
    if (requestedMode) clearRequestedMode()
  }, [requestedMode, clearRequestedMode])
  useEffect(() => {
    setDraftLimit(limit || undefined)
    return () => setDraftLimit(undefined)
  }, [limit, setDraftLimit])
  // The environments of the servers the run is aimed at.
  const targets = useMemo(() => {
    if (!model || environments.length === 0) return []
    const seen = new Map<string, ReturnType<typeof environmentOfHost>>()
    for (const host of hostsOfPattern(model, limit || 'all')) {
      const found = environmentOfHost(model, host, environments)
      const key = found.environment?.name ?? (found.conflicts.length > 0 ? '!conflict' : '')
      if (!seen.has(key)) seen.set(key, found)
    }
    return [...seen.values()]
  }, [model, environments, limit])

  // The project's inventories, and the first one's hosts and groups to choose a limit from.
  useEffect(() => {
    let current = true
    unwrap(window.playwerk.inventory.sources()).then(
      (found) => {
        if (!current) return
        setSources(found.sources)
        setSource((now) => now || (found.preferred ?? found.sources[0] ?? ''))
      },
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [])
  useEffect(() => {
    if (!source) return
    let current = true
    unwrap(window.playwerk.inventory.load({ source })).then(
      (result) => {
        if (current) setModel(result.status === 'ok' ? result.model : undefined)
      },
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [source])
  // The tags of the chosen playbook.
  useEffect(() => {
    if (!chosen) return
    let current = true
    unwrap(window.playwerk.run.listTags({ playbook: chosen, ...(source && { source }) })).then(
      (result) => {
        if (current) setAvailable(result.status === 'ok' ? result.tags : [])
      },
      () => current && setAvailable([]),
    )
    return () => {
      current = false
    }
  }, [chosen, source])

  const names = useMemo(
    () =>
      model
        ? [...Object.keys(model.groups).filter((g) => g !== 'all'), ...Object.keys(model.hosts)]
        : [],
    [model],
  )

  const submit = () => {
    if (!chosen) return
    void requestRun({
      playbook: chosen,
      ...(source && { source }),
      ...(limit && { limit }),
      tags: tags.filter((tag) => available.includes(tag)),
      skipTags: [],
      mode,
      diff,
      become,
      extraVars: parseExtraVars(extra),
      verbosity,
    })
  }

  return (
    <form
      className="flex flex-wrap items-end gap-x-3 gap-y-3 border-b bg-card px-5 py-3"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
      data-testid="run-form"
    >
      <label className={fieldLabel}>
        {t('run.form.playbook')}
        <select
          value={chosen}
          onChange={(event) => setPlaybook(event.target.value)}
          className={field}
          data-testid="run-playbook"
        >
          {playbooks.length === 0 && <option value="">{t('check.syntax.none')}</option>}
          {playbooks.map((entry) => (
            <option key={entry} value={entry}>
              {entry}
            </option>
          ))}
        </select>
      </label>
      <>
        <label className={fieldLabel}>
          {t('run.form.inventory')}
          <select
            value={source}
            onChange={(event) => setSource(event.target.value)}
            className={field}
            data-testid="run-inventory"
          >
            {sources.length === 0 && <option value="">{t('run.form.default')}</option>}
            {sources.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
        <label className={fieldLabel}>
          {t('run.form.limit')}
          <select
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
            className={field}
            data-testid="run-limit"
          >
            <option value="">{t('run.form.all')}</option>
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </>
      {available.length > 0 && (
        <fieldset className="flex flex-col gap-1 text-xs text-muted-foreground">
          <legend className="mb-1">{t('run.form.tags')}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 py-1 text-[13px] text-foreground">
            {available.map((tag) => (
              <label key={tag} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={tags.includes(tag)}
                  onChange={(event) =>
                    setTags(event.target.checked ? [...tags, tag] : tags.filter((x) => x !== tag))
                  }
                  data-testid={`run-tag-${tag}`}
                />
                {tag}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {targets.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-3 pb-1.5 text-[13px]"
          data-testid="run-environments"
        >
          <span className="text-muted-foreground">{t('run.form.targets')}</span>
          {targets.map((target, index) => (
            <EnvironmentBadge key={index} value={target} />
          ))}
        </div>
      )}
      <fieldset className="flex flex-col gap-1 text-xs text-muted-foreground">
        <legend className="mb-1">{t('run.form.mode')}</legend>
        <div className="flex gap-4 py-1 text-[13px] text-foreground">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="mode"
              checked={mode === 'check'}
              onChange={() => setMode('check')}
              data-testid="run-mode-check"
            />
            {t('run.form.check')}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="mode"
              checked={mode === 'run'}
              onChange={() => setMode('run')}
              data-testid="run-mode-run"
            />
            {t('run.form.run')}
          </label>
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-4 pb-1.5 text-[13px]">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={mode === 'check' || diff}
            disabled={mode === 'check'}
            onChange={(event) => setDiff(event.target.checked)}
          />
          {t('run.form.diff')}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={become}
            onChange={(event) => setBecome(event.target.checked)}
            data-testid="run-become"
          />
          {t('run.form.become')}
        </label>
        <label className="flex items-center gap-2">
          {t('run.form.verbosity')}
          <select
            value={verbosity}
            onChange={(event) => setVerbosity(Number(event.target.value))}
            className={field}
          >
            {[0, 1, 2, 3, 4].map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={cn(fieldLabel, 'w-full')}>
        {t('run.form.extra')}
        <textarea
          rows={2}
          value={extra}
          onChange={(event) => setExtra(event.target.value)}
          placeholder="name=wert"
          className={cn(field, 'font-mono text-xs')}
          data-testid="run-extra"
        />
        <span>{t('run.form.extraHint')}</span>
      </label>
      <div className="ml-auto">
        <Button
          type="submit"
          disabled={!chosen}
          variant={mode === 'run' ? 'destructive' : 'default'}
          data-testid="run-start"
        >
          <Play aria-hidden />
          {t(mode === 'check' ? 'run.form.startCheck' : 'run.form.startRun')}
        </Button>
      </div>
    </form>
  )
}

const STATUS_STYLE: Record<HostStatus, { icon: typeof CircleCheck; color: string }> = {
  ok: { icon: CircleCheck, color: 'text-success' },
  changed: { icon: CircleAlert, color: 'text-warning' },
  failed: { icon: CircleX, color: 'text-destructive' },
  unreachable: { icon: WifiOff, color: 'text-destructive' },
  skipped: { icon: SkipForward, color: 'text-muted-foreground' },
}

function DiffView({ result }: { result: HostResult }) {
  if (result.diffs.length === 0) return null
  const lines = result.diffs.flatMap((diff) =>
    diff.prepared
      ? diff.prepared.split('\n')
      : [
          ...(diff.before?.split('\n').map((line) => `-${line}`) ?? []),
          ...(diff.after?.split('\n').map((line) => `+${line}`) ?? []),
        ],
  )
  return (
    <pre
      className="mt-1 overflow-auto rounded-md bg-muted p-2 font-mono text-xs"
      data-testid="run-diff"
    >
      {lines.map((line, index) => (
        <div
          key={index}
          data-kind={
            line.startsWith('+') && !line.startsWith('+++')
              ? 'add'
              : line.startsWith('-') && !line.startsWith('---')
                ? 'del'
                : 'same'
          }
          className={cn(
            'whitespace-pre',
            line.startsWith('+') && !line.startsWith('+++') && 'bg-primary/15',
            line.startsWith('-') && !line.startsWith('---') && 'bg-destructive/15',
          )}
        >
          {line || ' '}
        </div>
      ))}
    </pre>
  )
}

function HostRow({ result }: { result: HostResult }) {
  const { t } = useTranslation()
  const { icon: Icon, color } = STATUS_STYLE[result.status]
  // A connection or login problem is explained in plain words, with what to do; Ansible's own text stays below.
  const failure =
    (result.status === 'unreachable' || result.status === 'failed') && result.msg
      ? classifyFailure(result.status, result.msg)
      : undefined
  const explained = failure !== undefined && failure !== 'unreachable' && failure !== 'unknown'
  return (
    <details
      open={explained || undefined}
      className="px-3 py-1 text-sm"
      data-testid="run-host"
      data-host={result.host}
      data-status={result.status}
    >
      <summary className="flex cursor-pointer items-center gap-2">
        <Icon className={cn('size-4 shrink-0', color)} aria-hidden />
        <span className="font-medium">{result.host}</span>
        <span className="text-xs text-muted-foreground">{t(`run.status.${result.status}`)}</span>
        {result.item && (
          <span className="font-mono text-xs text-muted-foreground">({result.item})</span>
        )}
        {result.msg && result.status !== 'ok' && result.status !== 'changed' && (
          <span
            className={cn(
              'truncate text-xs',
              result.status === 'skipped' ? 'text-muted-foreground' : 'text-destructive',
            )}
          >
            {explained ? t(`inventory.test.reason.${failure}`) : result.msg}
          </span>
        )}
      </summary>
      {explained && (
        <div
          className="mt-1 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs"
          data-testid="run-failure-hint"
          data-reason={failure}
        >
          <p>{t(`inventory.test.hint.${failure}`)}</p>
          <p className="mt-1 text-muted-foreground">
            {t('inventory.test.original')}: <span className="font-mono">{result.msg}</span>
          </p>
        </div>
      )}
      <DiffView result={result} />
      <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">
        {JSON.stringify(result.result, null, 2)}
      </pre>
    </details>
  )
}

function TaskBlock({ task }: { task: TaskView }) {
  const { t } = useTranslation()
  return (
    <li className="border-b" data-testid="run-task">
      <p className="px-3 py-1.5 text-sm font-medium">
        {task.isHandler && (
          <span className="mr-1 text-xs text-muted-foreground">{t('run.handler')}</span>
        )}
        {task.name}
      </p>
      <div>
        {task.results.map((result, index) => (
          <HostRow key={`${result.host}-${result.item ?? ''}-${index}`} result={result} />
        ))}
      </div>
    </li>
  )
}

function Summary({ run }: { run: RunState }) {
  const { t } = useTranslation()
  if (!run.stats) return null
  return (
    <table className="w-full text-sm" data-testid="run-summary">
      <thead>
        <tr className="border-b text-left text-xs text-muted-foreground">
          <th className="px-3 py-1">{t('run.summary.host')}</th>
          {(['ok', 'changed', 'failed', 'unreachable', 'skipped'] as const).map((key) => (
            <th key={key} className="px-2 py-1">
              {t(`run.status.${key}`)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Object.entries(run.stats).map(([host, s]) => (
          <tr key={host} className="border-b" data-testid={`summary-${host}`}>
            <td className="px-3 py-1 font-medium">{host}</td>
            <td className="px-2 py-1" data-col="ok">
              {s.ok}
            </td>
            <td className="px-2 py-1" data-col="changed">
              {s.changed}
            </td>
            <td className="px-2 py-1" data-col="failed">
              {s.failures}
            </td>
            <td className="px-2 py-1" data-col="unreachable">
              {s.unreachable}
            </td>
            <td className="px-2 py-1" data-col="skipped">
              {s.skipped}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** The live view of a run; `readOnly` for a run from the history (nothing to stop, nothing to start). */
export function LiveView({ run, readOnly = false }: { run: RunState; readOnly?: boolean }) {
  const { t } = useTranslation()
  const cancel = useRunStore((state) => state.cancel)
  const clear = useRunStore((state) => state.clear)
  const requestRun = useRunRequest()
  const [showLog, setShowLog] = useState(false)
  const [copied, setCopied] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const running = run.phase === 'running'
  const outcome = outcomeOf(run)

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])

  const seconds = Math.round((run.finished?.durationMs ?? now - run.startedAt) / 1000)
  // After a check that went well, the same run can be started for real with one click.
  const canRunForReal = !readOnly && run.options.mode === 'check' && outcome === 'success'

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="run-live">
      <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2">
        <p
          className="mr-auto text-sm"
          data-testid="run-status"
          data-phase={run.phase}
          data-outcome={outcome}
        >
          <span className="font-medium">{run.options.playbook}</span>{' '}
          <span className="text-muted-foreground">
            ({t(run.options.mode === 'check' ? 'run.form.check' : 'run.form.run')}) ·{' '}
            {running
              ? t('run.running')
              : run.error
                ? t('run.status.error')
                : t(`run.outcome.${outcome ?? 'failed'}`)}{' '}
            · {seconds} s
          </span>
        </p>
        {running && !readOnly && (
          <>
            <Busy label="" />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (window.confirm(t('run.cancelConfirm'))) cancel()
              }}
              data-testid="run-cancel"
            >
              <Square aria-hidden />
              {t('run.cancel')}
            </Button>
          </>
        )}
        {!running && canRunForReal && (
          <Button
            size="sm"
            onClick={() => void requestRun({ ...run.options, mode: 'run' })}
            data-testid="run-for-real"
          >
            <Play aria-hidden />
            {t('run.forReal')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => setShowLog(!showLog)}
          data-testid="run-toggle-log"
        >
          {t(showLog ? 'run.showTasks' : 'run.showLog')}
        </Button>
        {!running && !readOnly && (
          <Button size="sm" variant="ghost" onClick={clear} data-testid="run-new">
            {t('run.new')}
          </Button>
        )}
      </div>

      {run.error && (
        <p role="alert" className="px-3 py-2 text-sm text-destructive" data-testid="run-error">
          {run.error.reason === 'ansible-not-found'
            ? t('check.missingAnsible')
            : run.error.reason === 'busy'
              ? t('run.busy')
              : run.error.message}
        </p>
      )}

      {showLog ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b px-3 py-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void navigator.clipboard.writeText(run.log.join('\n')).then(() => setCopied(true))
              }}
              data-testid="run-copy"
            >
              <Copy aria-hidden />
              {t(copied ? 'run.copied' : 'run.copy')}
            </Button>
            {run.logCut && <span className="text-xs text-muted-foreground">{t('run.logCut')}</span>}
          </div>
          <pre
            className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs whitespace-pre-wrap"
            data-testid="run-log"
          >
            {run.log.join('\n')}
          </pre>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          {!running && run.plays.length === 0 && run.log.length > 0 && outcome !== 'aborted' && (
            // Ansible stopped before the first play (a bad inventory, a limit that matches nothing):
            // what it said is the reason, so it is shown without opening the log.
            <pre
              className="m-3 max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
              data-testid="run-early-output"
            >
              {run.log.slice(-12).join('\n')}
            </pre>
          )}
          <TaskHostMatrix run={run} />
          {run.plays.map((play, index) => (
            <section key={index} data-testid="run-play">
              {play.name && (
                <h3 className="border-b bg-muted/50 px-3 py-1.5 text-sm font-semibold">
                  {play.name}
                  {play.hosts && (
                    <span className="ml-2 font-normal text-muted-foreground">({play.hosts})</span>
                  )}
                </h3>
              )}
              <ul>
                {play.tasks.map((task) => (
                  <TaskBlock key={task.id} task={task} />
                ))}
              </ul>
            </section>
          ))}
          <Summary run={run} />
        </div>
      )}
    </div>
  )
}

/** The Run tab: the form to start a playbook, and the live view of the run. */
export function RunPanel() {
  const run = useRunStore((state) => state.run)
  return (
    <>
      {run ? (
        <LiveView run={run} />
      ) : (
        // The form scrolls inside the area: on a small window its buttons must not slip under the
        // status bar.
        <div className="min-h-0 flex-1 overflow-auto">
          <StartForm previous={undefined} />
        </div>
      )}
      <ProtectedRunDialog />
    </>
  )
}
