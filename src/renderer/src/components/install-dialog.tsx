import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, ShieldAlert } from 'lucide-react'
import type { InstallOutcome, InstallPlan, ManualReason } from '@shared/bridge/install'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { useInstall, type LogLine } from '@renderer/hooks/use-install'

interface InstallDialogProps {
  open: boolean
  /** `repair` fixes tools that are broken or too old; `install` sets up what is missing. */
  mode: 'install' | 'repair'
  onOpenChange: (open: boolean) => void
}

function CommandBlock({ command, label }: { command: string; label?: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-start gap-2 rounded-md bg-muted p-2">
      <code
        className="min-w-0 flex-1 font-mono text-xs break-all"
        data-testid="install-command"
        aria-label={label}
      >
        {command}
      </code>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        onClick={() => void navigator.clipboard.writeText(command)}
        aria-label={t('install.copy')}
        title={t('install.copy')}
      >
        <Copy />
      </Button>
    </div>
  )
}

function LogView({ log }: { log: LogLine[] }) {
  const { t } = useTranslation()
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' })
  }, [log])

  return (
    <div
      className="h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs"
      role="log"
      aria-label={t('install.log')}
      tabIndex={0}
    >
      {log.map((line) => (
        <div
          key={line.id}
          className={line.stream === 'stderr' ? 'break-all text-muted-foreground' : 'break-all'}
        >
          {line.text}
        </div>
      ))}
      <div ref={end} />
    </div>
  )
}

function Offer({
  plan,
  onStart,
  onClose,
}: {
  plan: InstallPlan
  onStart: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()

  if (plan.method === 'manual') {
    const reason: ManualReason = plan.reason
    return (
      <>
        <DialogDescription>{t(`install.manual.${reason}`)}</DialogDescription>
        {plan.command && <CommandBlock command={plan.command} />}
        <DialogFooter>
          <Button onClick={onClose}>{t('install.close')}</Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <>
      <DialogDescription>{t(`install.offer.${plan.method}`)}</DialogDescription>
      <ul className="flex flex-col gap-2">
        {plan.steps.map((step) => (
          <li key={step.command}>
            {step.privileged && (
              <p className="mb-1 flex items-center gap-1 text-sm">
                <ShieldAlert className="size-4 text-primary" aria-hidden />
                {t('install.adminNotice')}
              </p>
            )}
            <CommandBlock command={step.command} />
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t('install.network')}</p>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {t('install.later')}
        </Button>
        <Button onClick={onStart}>{t('install.start')}</Button>
      </DialogFooter>
    </>
  )
}

function outcomeKey(outcome: InstallOutcome) {
  return `install.outcome.${outcome}` as const
}

/**
 * The install dialog: explains what is missing, shows the exact commands, installs on one click
 * and follows the progress. Everything happens inside this modal.
 */
export function InstallDialog({ open, mode, onOpenChange }: InstallDialogProps) {
  const { t } = useTranslation()
  const { state, start, cancel, retry } = useInstall(open, mode === 'repair')
  const busy = state.phase === 'installing'
  const close = () => onOpenChange(false)

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        onEscapeKeyDown={(event) => busy && event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        data-testid="install-dialog"
      >
        <DialogTitle className="font-display text-lg">
          {t(mode === 'repair' ? 'install.titleRepair' : 'install.title')}
        </DialogTitle>

        {state.phase === 'planning' && (
          <DialogDescription asChild>
            <div>
              <Busy label={t('install.planning')} testId="install-busy" />
            </div>
          </DialogDescription>
        )}

        {state.phase === 'error' && (
          <>
            <DialogDescription>{t('install.error')}</DialogDescription>
            <p
              className="font-mono text-xs break-words text-muted-foreground"
              data-testid="install-error-detail"
            >
              {state.message}
            </p>
            <DialogFooter>
              <Button onClick={close}>{t('install.close')}</Button>
            </DialogFooter>
          </>
        )}

        {state.phase === 'offer' && <Offer plan={state.plan} onStart={start} onClose={close} />}

        {state.phase === 'installing' && (
          <>
            <DialogDescription asChild>
              <div>
                <Busy
                  testId="install-busy"
                  label={
                    state.verifying
                      ? t('install.verifying')
                      : state.step
                        ? t('install.progress', {
                            current: state.step.index + 1,
                            total: state.step.total,
                          })
                        : t('install.starting')
                  }
                />
              </div>
            </DialogDescription>
            {state.step?.privileged && !state.verifying && (
              <p className="flex items-center gap-1 text-sm" data-testid="install-admin-hint">
                <ShieldAlert className="size-4 text-primary" aria-hidden />
                {t('install.adminWaiting')}
              </p>
            )}
            {state.step && !state.verifying && <CommandBlock command={state.step.command} />}
            <LogView log={state.log} />
            <DialogFooter>
              <Button variant="outline" onClick={cancel}>
                {t('install.cancel')}
              </Button>
            </DialogFooter>
          </>
        )}

        {state.phase === 'finished' && (
          <>
            <DialogDescription
              className={state.outcome === 'success' ? 'flex items-center gap-2' : undefined}
              data-testid="install-outcome"
            >
              {state.outcome === 'success' && <Check className="size-4 text-primary" aria-hidden />}
              {t(outcomeKey(state.outcome))}
            </DialogDescription>
            {state.outcome === 'verification-failed' && state.report && (
              <p className="text-sm">
                {t('install.verifyHint', { min: state.report.minAnsibleCore })}
              </p>
            )}
            {state.log.length > 0 && state.outcome !== 'success' && <LogView log={state.log} />}
            <DialogFooter>
              {state.outcome === 'success' ? (
                <Button onClick={close}>{t('install.done')}</Button>
              ) : (
                <>
                  <Button variant="ghost" onClick={close}>
                    {t('install.close')}
                  </Button>
                  <Button onClick={retry}>{t('install.retry')}</Button>
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
