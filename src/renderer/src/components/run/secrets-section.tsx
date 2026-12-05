import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, KeyRound, ShieldCheck, TriangleAlert } from 'lucide-react'
import type { SecretFinding } from '@shared/secrets/scan'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/utils'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useSecretsStore } from '@renderer/stores/secrets-store'

function SecretRow({ finding }: { finding: SecretFinding }) {
  const { t } = useTranslation()
  const openFile = useEditorStore((state) => state.openFile)
  const setSection = useNavigationStore((state) => state.setSection)
  const encrypt = useSecretsStore((state) => state.encrypt)
  const ignore = useSecretsStore((state) => state.ignore)
  const action = useSecretsStore((state) => state.lastAction)
  const [reason, setReason] = useState<string | undefined>(undefined)
  const Icon = finding.severity === 'error' ? CircleAlert : TriangleAlert
  const mine =
    action?.path === finding.path && action.line === finding.line ? action.result : undefined

  return (
    <li
      className={cn(
        'rounded-md border px-3 py-2.5 text-sm',
        finding.severity === 'error'
          ? 'border-destructive/40 bg-destructive/10'
          : 'border-warning/30 bg-warning-soft',
      )}
      data-testid="secret"
      data-rule={finding.rule}
    >
      <div className="flex items-start gap-2">
        <Icon
          className={cn(
            'mt-0.5 size-4 shrink-0',
            finding.severity === 'error' ? 'text-destructive' : 'text-warning',
          )}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              setSection('editor')
              void openFile(finding.path, { line: finding.line, column: finding.column })
            }}
            className="text-left font-semibold outline-none hover:underline focus-visible:ring-[2px] focus-visible:ring-ring/60"
            data-testid="secret-open"
          >
            {t(`secrets.rule.${finding.rule}`)}
          </button>
          <p className="font-mono text-xs text-muted-foreground">
            {finding.path}:{finding.line}
            {finding.variable && <> · {finding.variable}</>} · {finding.preview}
          </p>
          <p className="text-xs text-muted-foreground">{t(`secrets.advice.${finding.rule}`)}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {finding.variable && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void encrypt(finding)}
              data-testid="secret-encrypt"
            >
              <KeyRound aria-hidden />
              {t('secrets.encrypt')}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setReason(reason === undefined ? '' : undefined)}
            data-testid="secret-ignore"
          >
            {t('secrets.ignore')}
          </Button>
        </div>
      </div>
      {mine && mine.status !== 'ok' && (
        <p
          role="alert"
          className="mt-1 ml-6 text-xs text-destructive"
          data-testid="secret-action-note"
        >
          {mine.status === 'locked'
            ? t('secrets.locked')
            : mine.status === 'conflict'
              ? t('secrets.conflict')
              : mine.status === 'changed'
                ? t('secrets.changed')
                : t('secrets.actionFailed')}
        </p>
      )}
      {reason !== undefined && (
        <form
          className="mt-2 ml-6 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (reason.trim().length >= 3) void ignore(finding, reason.trim())
          }}
        >
          <input
            autoFocus
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('secrets.reason')}
            aria-label={t('secrets.reason')}
            className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
            data-testid="secret-reason"
          />
          <Button
            type="submit"
            size="sm"
            disabled={reason.trim().length < 3}
            data-testid="secret-ignore-save"
          >
            {t('secrets.ignoreSave')}
          </Button>
        </form>
      )}
    </li>
  )
}

/** The Git hook that stops a commit with a secret in it, also outside Playwerk. */
function HookBlock() {
  const { t } = useTranslation()
  const hook = useSecretsStore((state) => state.hook)
  const busy = useSecretsStore((state) => state.hookBusy)
  const failed = useSecretsStore((state) => state.hookFailed)
  const load = useSecretsStore((state) => state.loadHook)
  const install = useSecretsStore((state) => state.installHook)
  const remove = useSecretsStore((state) => state.removeHook)

  useEffect(() => {
    void load()
  }, [load])

  if (!hook || hook.status === 'unsupported') return null
  return (
    <div
      className="flex flex-col gap-1 rounded-md border bg-card p-3 text-sm"
      data-testid="hook-block"
      data-status={hook.status}
    >
      <p className="pw-section-label">{t('secrets.hook.title')}</p>
      <p className="text-xs text-muted-foreground">{t('secrets.hook.text')}</p>
      {hook.status === 'not-git' && (
        <p className="text-xs text-muted-foreground" data-testid="hook-not-git">
          {t('secrets.hook.notGit')}
        </p>
      )}
      {hook.status === 'none' && (
        <div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void install()}
            data-testid="hook-install"
          >
            {t('secrets.hook.install')}
          </Button>
        </div>
      )}
      {hook.status === 'installed' && (
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1 text-xs" data-testid="hook-installed">
            <ShieldCheck className="size-4 text-primary" aria-hidden />
            {t('secrets.hook.installed')}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void remove()}
            data-testid="hook-remove"
          >
            {t('secrets.hook.remove')}
          </Button>
        </div>
      )}
      {hook.status === 'other' && (
        <div className="flex flex-col gap-1" data-testid="hook-other">
          <p className="text-xs">{t(`secrets.hook.other.${hook.framework}`)}</p>
          <pre
            className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
            data-testid="hook-snippet"
          >
            {hook.snippet}
          </pre>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-xs text-destructive" data-testid="hook-failed">
          {t('secrets.hook.failed')}
        </p>
      )}
    </div>
  )
}

/** Secrets that stand in the clear in the project's files, with quick actions. */
export function SecretsSection() {
  const { t } = useTranslation()
  const { findings, ran, running, failed, excepted, problems, incomplete } = useSecretsStore()
  const scan = useSecretsStore((state) => state.scanProject)

  return (
    <section
      aria-labelledby="secrets-title"
      className="flex flex-col gap-2"
      data-testid="secrets-section"
    >
      <h2 id="secrets-title" className="font-display text-lg">
        {t('secrets.title')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('secrets.text')}</p>
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={() => void scan()} disabled={running} data-testid="secrets-run">
          {t('secrets.run')}
        </Button>
        {running && <Busy label={t('check.running')} />}
      </div>
      <div className="rounded-md border">
        {failed && (
          <p
            role="alert"
            className="px-3 py-2 text-sm text-destructive"
            data-testid="secrets-failed"
          >
            {t('check.failedToRun')}
          </p>
        )}
        {ran && !failed && findings.length === 0 && (
          <p className="flex items-center gap-2 px-3 py-2 text-sm" data-testid="secrets-clean">
            <ShieldCheck className="size-4 text-primary" aria-hidden />
            {t('secrets.clean')}
          </p>
        )}
        {findings.length > 0 && (
          <>
            <p className="px-3 py-2 text-sm font-medium" data-testid="secrets-summary">
              {t('secrets.count', { count: findings.length })}
            </p>
            <ul className="flex flex-col gap-1.5 p-2" data-testid="secrets-findings">
              {findings.map((finding) => (
                <SecretRow
                  key={`${finding.path}:${finding.line}:${finding.rule}:${finding.column}`}
                  finding={finding}
                />
              ))}
            </ul>
          </>
        )}
        {ran && (excepted > 0 || incomplete || problems.length > 0) && (
          <div className="border-t px-3 py-2 text-xs text-muted-foreground">
            {excepted > 0 && (
              <p data-testid="secrets-excepted">{t('secrets.excepted', { count: excepted })}</p>
            )}
            {incomplete && <p>{t('secrets.incomplete')}</p>}
            {problems.map((problem) => (
              <p key={problem.line} className="text-destructive" data-testid="secrets-problem">
                {t('secrets.problem', { line: problem.line, message: problem.message })}
              </p>
            ))}
          </div>
        )}
      </div>
      <HookBlock />
      <p
        className="rounded-md bg-secondary px-3 py-2.5 text-xs text-foreground-soft"
        data-testid="secrets-detection"
      >
        {t('secrets.detection')}
      </p>
    </section>
  )
}
