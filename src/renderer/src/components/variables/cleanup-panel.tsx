import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import type { CleanupFinding, CleanupKind, CleanupReport } from '@shared/cleanup'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { canRemove } from './cleanup-actions'
import { IgnoreDialog, RemoveDialog } from './cleanup-dialogs'
import { unwrap } from '@renderer/lib/ipc'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'

const KINDS: CleanupKind[] = [
  'unused-variable',
  'undefined-variable',
  'redundant-definition',
  'unused-role',
  'unused-template',
  'unused-file',
]

/** A role is a folder: its tasks file is the place to look at. */
const openTarget = (finding: CleanupFinding): { path: string; line?: number } =>
  finding.kind === 'unused-role'
    ? { path: `${finding.path}/tasks/main.yml` }
    : { path: finding.path, ...(finding.line !== undefined && { line: finding.line }) }

function openAt(target: { path: string; line?: number }): void {
  void useEditorStore
    .getState()
    .openFile(target.path, target.line === undefined ? undefined : { line: target.line })
  useNavigationStore.getState().setSection('editor')
}

/**
 * The clean-up report (M5-01): what is left over in the project. Something is called unused only
 * when that is certain; whatever the analysis cannot see is marked "not certain" and says why.
 */
export function CleanupPanel() {
  const { t } = useTranslation()
  const [report, setReport] = useState<CleanupReport | undefined>()
  const [failed, setFailed] = useState(false)
  const [round, setRound] = useState(0)
  const [kind, setKind] = useState<CleanupKind | ''>('')
  const [certainty, setCertainty] = useState<'' | 'sure' | 'unsure'>('')
  const [removing, setRemoving] = useState<CleanupFinding | undefined>()
  const [ignoring, setIgnoring] = useState<CleanupFinding | undefined>()
  const reload = () => setRound((n) => n + 1)

  useEffect(() => {
    let current = true
    unwrap(window.playwerk.cleanup.report()).then(
      (found) => {
        if (!current) return
        setReport(found)
        setFailed(false)
      },
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [round])

  const shown = useMemo(
    () =>
      (report?.findings ?? []).filter(
        (finding) =>
          (kind === '' || finding.kind === kind) &&
          (certainty === '' || finding.certainty === certainty),
      ),
    [report, kind, certainty],
  )
  const count = (which: CleanupKind) =>
    (report?.findings ?? []).filter((finding) => finding.kind === which).length

  return (
    <section
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4"
      aria-label={t('cleanup.title')}
      data-testid="cleanup-panel"
    >
      <header className="flex flex-wrap items-center gap-3">
        <h2 className="font-display text-lg">{t('cleanup.title')}</h2>
        <span className="flex-1" />
        <select
          value={kind}
          onChange={(event) => setKind(event.target.value as CleanupKind | '')}
          aria-label={t('cleanup.filterKind')}
          className="rounded-md border bg-background px-2 py-1 text-sm"
          data-testid="cleanup-filter-kind"
        >
          <option value="">{t('cleanup.allKinds')}</option>
          {KINDS.map((each) => (
            <option key={each} value={each}>
              {t(`cleanup.kind.${each}`)} ({count(each)})
            </option>
          ))}
        </select>
        <select
          value={certainty}
          onChange={(event) => setCertainty(event.target.value as '' | 'sure' | 'unsure')}
          aria-label={t('cleanup.filterCertainty')}
          className="rounded-md border bg-background px-2 py-1 text-sm"
          data-testid="cleanup-filter-certainty"
        >
          <option value="">{t('cleanup.allCertainty')}</option>
          <option value="sure">{t('cleanup.sure')}</option>
          <option value="unsure">{t('cleanup.unsure')}</option>
        </select>
        <Button
          size="sm"
          variant="ghost"
          onClick={reload}
          aria-label={t('cleanup.refresh')}
          data-testid="cleanup-refresh"
        >
          <RefreshCw aria-hidden />
        </Button>
      </header>
      <p className="max-w-3xl text-sm text-muted-foreground">{t('cleanup.intro')}</p>
      {failed && <p className="text-sm text-destructive">{t('cleanup.failed')}</p>}
      {!report && !failed && <Busy label={t('cleanup.loading')} />}
      {report?.incomplete && (
        <p className="text-sm text-warning" data-testid="cleanup-incomplete">
          {t('cleanup.incomplete')}
        </p>
      )}
      {report && shown.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="cleanup-empty">
          {t('cleanup.none')}
        </p>
      )}
      {KINDS.map((each) => {
        const group = shown.filter((finding) => finding.kind === each)
        if (group.length === 0) return null
        return (
          <section
            key={each}
            className="flex flex-col gap-1"
            data-testid="cleanup-group"
            data-kind={each}
          >
            <h3 className="font-display text-base">
              {t(`cleanup.kind.${each}`)}{' '}
              <span className="text-muted-foreground">({group.length})</span>
            </h3>
            <p className="max-w-3xl text-xs text-muted-foreground">
              {t(`cleanup.kindHint.${each}`)}
            </p>
            <ul className="divide-y rounded-lg border">
              {group.map((finding) => (
                <li
                  key={finding.id}
                  className="flex flex-col gap-0.5 px-3 py-2 text-sm"
                  data-testid="cleanup-finding"
                  data-name={finding.name ?? ''}
                  data-certainty={finding.certainty}
                >
                  <div className="flex items-center gap-2">
                    {finding.name &&
                      finding.kind !== 'unused-template' &&
                      finding.kind !== 'unused-file' && (
                        <span className="font-mono">{finding.name}</span>
                      )}
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left font-mono text-xs text-muted-foreground hover:underline"
                      onClick={() => openAt(openTarget(finding))}
                      data-testid="cleanup-open"
                    >
                      {finding.path}
                      {finding.line !== undefined && `:${finding.line}`}
                    </button>
                    <span
                      className={
                        finding.certainty === 'sure' ? 'pw-badge-success' : 'pw-badge-warning'
                      }
                      data-testid="cleanup-certainty"
                    >
                      {t(finding.certainty === 'sure' ? 'cleanup.sure' : 'cleanup.unsure')}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    {canRemove(finding) && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setRemoving(finding)}
                        data-testid="cleanup-remove"
                      >
                        {t('cleanup.remove.action')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setIgnoring(finding)}
                      data-testid="cleanup-ignore"
                    >
                      {t('cleanup.ignore.action')}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground" data-testid="cleanup-reason">
                    {t(`cleanup.reason.${finding.reason}`)}
                    {finding.detail !== undefined &&
                      ` ${t(`cleanup.detail.${finding.kind}`, { detail: finding.detail })}`}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {report && report.ignored.length > 0 && (
        <details className="max-w-3xl text-sm" data-testid="cleanup-exceptions">
          <summary className="cursor-pointer font-display text-base">
            {t('cleanup.exceptions', { count: report.ignored.length })}
          </summary>
          <ul className="mt-1 divide-y rounded-lg border">
            {report.ignored.map((entry) => (
              <li
                key={`${entry.kind}|${entry.name ?? ''}|${entry.path ?? ''}`}
                className="flex items-center gap-2 px-3 py-2"
                data-testid="cleanup-exception"
              >
                <span className="min-w-0 flex-1">
                  <span className="font-mono">{entry.name ?? entry.path}</span>
                  <span className="text-xs text-muted-foreground">
                    {' '}
                    · {t(`cleanup.kind.${entry.kind}`)} · {entry.reason}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="cleanup-unignore"
                  onClick={() =>
                    void unwrap(
                      window.playwerk.cleanup.unignore({
                        kind: entry.kind,
                        ...(entry.name !== undefined && { name: entry.name }),
                        ...(entry.path !== undefined && { path: entry.path }),
                      }),
                    ).then(reload)
                  }
                >
                  {t('cleanup.unignore')}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <RemoveDialog
        finding={removing}
        onClose={() => setRemoving(undefined)}
        onDone={() => {
          setRemoving(undefined)
          reload()
        }}
      />
      <IgnoreDialog
        finding={ignoring}
        onClose={() => setIgnoring(undefined)}
        onDone={() => {
          setIgnoring(undefined)
          reload()
        }}
      />
    </section>
  )
}
