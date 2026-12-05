import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import { environmentStyle } from '@shared/environments'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/utils'
import { useRunStore, type PendingRun } from '@renderer/stores/run-store'
import type { EnvironmentColor } from '@shared/project'

function TypeToConfirm({ pending }: { pending: PendingRun }) {
  const { t } = useTranslation()
  const start = useRunStore((state) => state.start)
  const setPending = useRunStore((state) => state.setPending)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const allTyped = pending.mustType.every((name) => typed[name] === name)
  const changes = pending.check ? Object.entries(pending.check.changed) : []

  const changeCount = changes.reduce((sum, [, tasks]) => sum + tasks.length, 0)
  const time = pending.check
    ? new Date(pending.check.finishedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : ''

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        if (allTyped) start(pending.options)
      }}
    >
      <div className="flex items-center gap-2.5 border-b border-destructive/40 bg-destructive/15 px-5 py-3.5">
        <ShieldAlert className="size-5 shrink-0 text-destructive" aria-hidden />
        <DialogTitle className="text-[15px] font-semibold text-destructive">
          {t('run.protected.title')}
        </DialogTitle>
        <span className="ml-auto truncate font-mono text-xs text-muted-foreground">
          {pending.options.playbook}
          {pending.options.limit && ` · -l ${pending.options.limit}`}
        </span>
      </div>

      <div className="flex min-h-0 flex-col gap-3.5 overflow-auto px-5 py-4">
        <DialogDescription>
          {t('run.protected.text', {
            playbook: pending.options.playbook,
            count: pending.hosts.length,
          })}
        </DialogDescription>

        <div className="grid grid-cols-2 gap-2.5" data-testid="protected-tiles">
          <div className="rounded-lg bg-secondary px-3 py-2.5">
            <div className="text-[22px] leading-tight font-bold">{pending.hosts.length}</div>
            <div className="text-xs text-muted-foreground">{t('run.protected.tileHosts')}</div>
          </div>
          <div className="rounded-lg bg-warning-soft px-3 py-2.5">
            <div className="text-[22px] leading-tight font-bold text-warning">
              {pending.check ? changeCount : '–'}
            </div>
            <div className="text-xs text-muted-foreground">{t('run.protected.tileChanges')}</div>
          </div>
        </div>

        <div
          className="max-h-40 overflow-auto rounded-md border p-2 text-sm"
          data-testid="protected-hosts"
        >
          {pending.byEnvironment.map((group) => (
            <div
              key={group.name}
              className="mb-1"
              data-testid="protected-group"
              data-environment={group.name}
            >
              <p className="flex items-center gap-1.5 font-medium">
                <span
                  className={cn(
                    'inline-block size-2.5 rounded-full',
                    group.color
                      ? environmentStyle[group.color as EnvironmentColor].dot
                      : 'bg-muted-foreground',
                  )}
                  aria-hidden
                />
                {group.name || t('run.protected.noEnvironment')}
                {group.protection === 'high' && (
                  <span className="text-xs font-normal text-destructive">
                    ({t('environments.protectionHigh')})
                  </span>
                )}
              </p>
              <p className="ml-4 font-mono text-xs text-muted-foreground">
                {group.hosts.join(', ')}
              </p>
            </div>
          ))}
        </div>

        <section
          aria-label={t('run.protected.checkTitle')}
          data-testid="protected-check"
          className="flex flex-col gap-1.5"
        >
          <h3 className="pw-section-label">
            {t('run.protected.whatHappens')}
            {pending.check && ` · ${t('run.protected.fromCheck', { time })}`}
          </h3>
          {!pending.check && (
            <p className="text-sm text-muted-foreground" data-testid="protected-no-check">
              {t('run.protected.noCheck')}
            </p>
          )}
          {pending.check && changes.length === 0 && (
            <p className="text-sm text-muted-foreground">{t('run.protected.nothingChanges')}</p>
          )}
          {changes.length > 0 && (
            <ul
              className="grid max-h-28 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 overflow-auto text-[13px]"
              data-testid="protected-changes"
            >
              {changes.map(([host, tasks]) => (
                <li key={host} className="col-span-2 grid grid-cols-subgrid">
                  <b className="font-semibold">{host}:</b>{' '}
                  <span className="text-foreground-soft">{tasks.join(' · ')}</span>
                </li>
              ))}
            </ul>
          )}
          {pending.stale && (
            <div
              className="flex items-center gap-2 text-sm text-destructive"
              role="alert"
              data-testid="protected-stale"
            >
              <span>{t('run.protected.stale')}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => start({ ...pending.options, mode: 'check', diff: true })}
                data-testid="protected-recheck"
              >
                {t('run.protected.recheck')}
              </Button>
            </div>
          )}
        </section>

        {pending.mustType.map((name) => (
          <label key={name} className="flex flex-col gap-1.5 text-[13px]">
            <span className="text-foreground-soft">{t('run.protected.type', { name })}</span>
            <input
              autoComplete="off"
              value={typed[name] ?? ''}
              onChange={(event) => setTyped({ ...typed, [name]: event.target.value })}
              className="rounded-md border border-destructive/60 bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-destructive/50"
              data-testid={`protected-type-${name}`}
            />
          </label>
        ))}
      </div>

      <DialogFooter className="items-center border-t px-5 py-3">
        {pending.check && !pending.stale && (
          <span className="mr-auto text-xs text-muted-foreground" data-testid="protected-current">
            {t('run.protected.checkCurrent', { time })}
          </span>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={() => setPending(undefined)}
          data-testid="protected-cancel"
        >
          {t('run.protected.cancel')}
        </Button>
        <Button
          type="submit"
          variant="destructive"
          disabled={!allTyped}
          data-testid="protected-confirm"
        >
          {t('run.protected.confirm')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** The dialog that stands between the user and a real run on protected servers. */
export function ProtectedRunDialog() {
  const pending = useRunStore((state) => state.pending)
  const setPending = useRunStore((state) => state.setPending)
  return (
    <Dialog open={pending !== undefined} onOpenChange={(open) => !open && setPending(undefined)}>
      <DialogContent
        data-testid="protected-dialog"
        className="max-w-[640px] gap-0 overflow-hidden p-0"
      >
        {pending && <TypeToConfirm key={JSON.stringify(pending.options)} pending={pending} />}
      </DialogContent>
    </Dialog>
  )
}
