import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, ExternalLink, Info, ShieldCheck, TriangleAlert } from 'lucide-react'
import type { Finding, FindingSeverity } from '@shared/check'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { unwrap } from '@renderer/lib/ipc'
import { cn } from '@renderer/lib/utils'
import { useCheckStore, type CheckKind } from '@renderer/stores/check-store'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useVaultStore } from '@renderer/stores/vault-store'
import { SecretsSection } from './secrets-section'

const SEVERITY_ICON = { error: CircleAlert, warning: TriangleAlert, info: Info } as const
const SEVERITY_COLOR: Record<FindingSeverity, string> = {
  error: 'text-destructive',
  warning: 'text-amber-600 dark:text-amber-400',
  info: 'text-muted-foreground',
}

/** The playbooks of the project: at the top and in `playbooks/`, as the explorer shows them. */
function usePlaybooks(): string[] {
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
    ).then((lists) => {
      if (current) setPlaybooks([...new Set(lists.flat())].sort())
    })
    return () => {
      current = false
    }
  }, [path])
  return playbooks
}

function FindingRow({ finding }: { finding: Finding }) {
  const { t } = useTranslation()
  const openFile = useEditorStore((state) => state.openFile)
  const setSection = useNavigationStore((state) => state.setSection)
  const Icon = SEVERITY_ICON[finding.severity]
  return (
    <li
      className="flex items-start gap-2 border-b px-3 py-2 text-sm"
      data-testid="finding"
      data-rule={finding.rule}
      data-severity={finding.severity}
    >
      <Icon
        className={cn('mt-0.5 size-4 shrink-0', SEVERITY_COLOR[finding.severity])}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => {
            setSection('editor')
            void openFile(finding.path, {
              line: finding.line,
              ...(finding.column && { column: finding.column }),
            })
          }}
          className="text-left outline-none hover:underline focus-visible:ring-[2px] focus-visible:ring-ring/60"
          title={t('check.open', { path: finding.path, line: finding.line })}
          data-testid="finding-open"
        >
          {finding.message}
        </button>
        <p className="font-mono text-xs text-muted-foreground">
          {finding.path}:{finding.line}
          {finding.rule && <> · {finding.rule}</>}
        </p>
      </div>
      {finding.docUrl && (
        <button
          type="button"
          onClick={() => void window.playwerk.shell.openExternal({ url: finding.docUrl! })}
          className="flex shrink-0 items-center gap-1 text-xs text-primary hover:underline"
          title={finding.docUrl}
          data-testid="finding-doc"
        >
          <ExternalLink className="size-3" aria-hidden />
          {t('check.rule')}
        </button>
      )}
    </li>
  )
}

/** The result of a check. With `path`, only the findings of that file (the editor's side panel). */
export function Results({ kind, path }: { kind: CheckKind; path?: string }) {
  const { t } = useTranslation()
  const all = useCheckStore((state) => state.findings[kind])
  const findings = path === undefined ? all : all.filter((finding) => finding.path === path)
  const problem = useCheckStore((state) => state.problem[kind])
  const ran = useCheckStore((state) => state.ran[kind])
  const ask = useVaultStore((state) => state.ask)
  const vaultIds = useVaultStore((state) => state.status?.ids)

  if (!ran) return null
  if (problem === 'failed-to-run' || problem?.status === 'failed') {
    return (
      <p
        role="alert"
        className="px-3 py-2 text-sm text-destructive"
        data-testid={`${kind}-problem`}
      >
        {problem === 'failed-to-run' ? t('check.failedToRun') : problem.message}
      </p>
    )
  }
  if (problem?.status === 'missing-tool') {
    return (
      <p role="alert" className="px-3 py-2 text-sm" data-testid={`${kind}-missing`}>
        {t(problem.tool === 'ansible-lint' ? 'check.missingLint' : 'check.missingAnsible')}
      </p>
    )
  }
  if (problem?.status === 'vault-locked') {
    return (
      <div
        role="alert"
        className="flex items-center gap-3 px-3 py-2 text-sm"
        data-testid={`${kind}-vault`}
      >
        <span>{t('check.vaultLocked')}</span>
        <Button
          size="sm"
          onClick={() => ask(vaultIds?.find((id) => !id.unlocked)?.id ?? 'default')}
        >
          {t('editor.unlockButton')}
        </Button>
      </div>
    )
  }
  if (findings.length === 0) {
    return (
      <p className="flex items-center gap-2 px-3 py-2 text-sm" data-testid={`${kind}-clean`}>
        <ShieldCheck className="size-4 text-primary" aria-hidden />
        {t('check.clean')}
      </p>
    )
  }
  const counts = (['error', 'warning', 'info'] as const)
    .map(
      (severity) =>
        [severity, findings.filter((finding) => finding.severity === severity).length] as const,
    )
    .filter(([, count]) => count > 0)
  return (
    <div>
      <p className="px-3 py-2 text-sm font-medium" data-testid={`${kind}-summary`}>
        {counts.map(([severity, count]) => t(`check.count.${severity}`, { count })).join(' · ')}
      </p>
      <ul data-testid={`${kind}-findings`}>
        {findings.map((finding, index) => (
          <FindingRow
            key={`${finding.path}:${finding.line}:${finding.rule ?? ''}:${index}`}
            finding={finding}
          />
        ))}
      </ul>
    </div>
  )
}

/** Checks of the project's playbooks and roles: ansible-lint and the syntax check, with a list of what they found. */
export function CheckPanel() {
  const { t } = useTranslation()
  const running = useCheckStore((state) => state.running)
  const lint = useCheckStore((state) => state.lint)
  const syntax = useCheckStore((state) => state.syntax)
  const playbooks = usePlaybooks()
  const [playbook, setPlaybook] = useState('')
  const chosen = playbook !== '' ? playbook : (playbooks[0] ?? '')

  return (
    <div className="flex flex-col gap-6 overflow-auto p-4" data-testid="check-panel">
      <section aria-labelledby="lint-title" className="flex flex-col gap-2">
        <h2 id="lint-title" className="font-display text-lg">
          {t('check.lint.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('check.lint.text')}</p>
        <div className="flex items-center gap-3">
          <Button
            size="sm"
            onClick={() => void lint()}
            disabled={running !== undefined}
            data-testid="lint-run"
          >
            {t('check.lint.run')}
          </Button>
          {running === 'lint' && <Busy label={t('check.running')} testId="lint-running" />}
        </div>
        <div className="rounded-md border">
          <Results kind="lint" />
        </div>
      </section>

      <section aria-labelledby="syntax-title" className="flex flex-col gap-2">
        <h2 id="syntax-title" className="font-display text-lg">
          {t('check.syntax.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('check.syntax.text')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={chosen}
            onChange={(event) => setPlaybook(event.target.value)}
            aria-label={t('check.syntax.playbook')}
            className="rounded-md border bg-background px-2 py-1 text-sm"
            data-testid="syntax-playbook"
          >
            {playbooks.length === 0 && <option value="">{t('check.syntax.none')}</option>}
            {playbooks.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            onClick={() => void syntax(chosen)}
            disabled={running !== undefined || chosen === ''}
            data-testid="syntax-run"
          >
            {t('check.syntax.run')}
          </Button>
          {running === 'syntax' && <Busy label={t('check.running')} testId="syntax-running" />}
        </div>
        <div className="rounded-md border">
          <Results kind="syntax" />
        </div>
      </section>

      <SecretsSection />
    </div>
  )
}
