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

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (allTyped) start(pending.options)
      }}
    >
      <DialogTitle className="flex items-center gap-2 font-display text-lg">
        <ShieldAlert className="size-5 text-destructive" aria-hidden />
        {t('run.protected.title')}
      </DialogTitle>
      <DialogDescription>
        {t('run.protected.text', {
          playbook: pending.options.playbook,
          count: pending.hosts.length,
        })}
      </DialogDescription>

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
            <p className="ml-4 font-mono text-xs text-muted-foreground">{group.hosts.join(', ')}</p>
          </div>
        ))}
      </div>

      <section aria-label={t('run.protected.checkTitle')} data-testid="protected-check">
        <h3 className="text-sm font-medium">{t('run.protected.checkTitle')}</h3>
        {!pending.check && (
          <p className="text-sm text-muted-foreground" data-testid="protected-no-check">
            {t('run.protected.noCheck')}
          </p>
        )}
        {pending.check && changes.length === 0 && (
          <p className="text-sm text-muted-foreground">{t('run.protected.nothingChanges')}</p>
        )}
        {changes.length > 0 && (
          <ul className="max-h-28 overflow-auto text-xs" data-testid="protected-changes">
            {changes.map(([host, tasks]) => (
              <li key={host}>
                <span className="font-medium">{host}</span>: {tasks.join(', ')}
              </li>
            ))}
          </ul>
        )}
        {pending.stale && (
          <div
            className="mt-1 flex items-center gap-2 text-sm text-destructive"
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
        <label key={name} className="flex flex-col gap-1 text-sm">
          {t('run.protected.type', { name })}
          <input
            autoComplete="off"
            value={typed[name] ?? ''}
            onChange={(event) => setTyped({ ...typed, [name]: event.target.value })}
            className="rounded-md border bg-background px-2 py-1.5 font-mono text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
            data-testid={`protected-type-${name}`}
          />
        </label>
      ))}

      <DialogFooter>
        <Button
          type="button"
          variant="ghost"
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
      <DialogContent data-testid="protected-dialog">
        {pending && <TypeToConfirm key={JSON.stringify(pending.options)} pending={pending} />}
      </DialogContent>
    </Dialog>
  )
}
