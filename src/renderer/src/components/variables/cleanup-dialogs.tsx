import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CleanupFinding } from '@shared/cleanup'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { unwrap } from '@renderer/lib/ipc'

interface Line {
  no: number
  text: string
  removed: boolean
}

/** Shows what would change before a variable is taken out of its file (M5-01.3). */
export function RemoveDialog({
  finding,
  onClose,
  onDone,
}: {
  finding: CleanupFinding | undefined
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [lines, setLines] = useState<Line[] | undefined>()
  const [problem, setProblem] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  const path = finding?.path
  const name = finding?.name
  const line = finding?.line
  useEffect(() => {
    if (path === undefined || name === undefined || line === undefined) return
    let current = true
    unwrap(window.playwerk.cleanup.preview({ path, name, line })).then(
      (answer) => {
        if (!current) return
        if (answer.ok) setLines(answer.lines)
        else setProblem(answer.reason)
      },
      () => current && setProblem('failed'),
    )
    return () => {
      current = false
    }
  }, [path, name, line])

  const apply = async () => {
    if (path === undefined || name === undefined || line === undefined) return
    setBusy(true)
    try {
      const answer = await unwrap(window.playwerk.cleanup.remove({ path, name, line }))
      if (answer.ok) onDone()
      else setProblem(answer.reason)
    } catch {
      setProblem('failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={finding !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="cleanup-remove-dialog" className="max-w-2xl">
        <DialogTitle className="font-display text-lg">
          {t('cleanup.remove.title', { name: name ?? '' })}
        </DialogTitle>
        <DialogDescription>{t('cleanup.remove.text', { path: path ?? '' })}</DialogDescription>
        {problem ? (
          <p className="text-sm text-destructive" data-testid="cleanup-remove-problem">
            {t(`cleanup.remove.problem.${problem}`, {
              defaultValue: t('cleanup.remove.problem.failed'),
            })}
          </p>
        ) : (
          <pre
            className="max-h-72 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-xs"
            data-testid="cleanup-remove-preview"
          >
            {lines?.map((each) => (
              <div
                key={each.no}
                data-removed={each.removed || undefined}
                className={
                  each.removed ? 'bg-destructive/15 text-destructive' : 'text-muted-foreground'
                }
              >
                {`${String(each.no).padStart(4)} ${each.removed ? '−' : ' '} ${each.text}`}
              </div>
            ))}
          </pre>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('gitView.branch.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={busy || lines === undefined || problem !== undefined}
            onClick={() => void apply()}
            data-testid="cleanup-remove-confirm"
          >
            {t('cleanup.remove.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Asks for the reason, then leaves the finding out of the report for good (M5-01.4). */
export function IgnoreDialog({
  finding,
  onClose,
  onDone,
}: {
  finding: CleanupFinding | undefined
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (!finding) return
    setBusy(true)
    setFailed(false)
    try {
      // A variable or a role is meant everywhere; a file only at its place.
      const byPath = finding.kind === 'unused-template' || finding.kind === 'unused-file'
      await unwrap(
        window.playwerk.cleanup.ignore({
          kind: finding.kind,
          reason: reason.trim(),
          ...(byPath || finding.name === undefined
            ? { path: finding.path }
            : { name: finding.name }),
        }),
      )
      setReason('')
      onDone()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={finding !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="cleanup-ignore-dialog">
        <DialogTitle className="font-display text-lg">{t('cleanup.ignore.title')}</DialogTitle>
        <DialogDescription>
          {t('cleanup.ignore.text', { what: finding?.name ?? finding?.path ?? '' })}
        </DialogDescription>
        <label className="flex flex-col gap-1 text-sm">
          {t('cleanup.ignore.reason')}
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="rounded-md border bg-background px-2 py-1"
            data-testid="cleanup-ignore-reason"
            autoFocus
          />
        </label>
        {failed && <p className="text-sm text-destructive">{t('cleanup.ignore.failed')}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('gitView.branch.cancel')}
          </Button>
          <Button
            disabled={busy || reason.trim().length < 3}
            onClick={() => void save()}
            data-testid="cleanup-ignore-confirm"
          >
            {t('cleanup.ignore.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
