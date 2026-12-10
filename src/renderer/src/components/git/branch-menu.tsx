import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitBranch, GitMerge, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { unwrap } from '@renderer/lib/ipc'
import { useGitStore, type CommitFailure } from '@renderer/stores/git-store'
import { groupBranches, type BranchEntry } from './branch-groups'

type Step =
  | { kind: 'list' }
  | { kind: 'changes'; name: string; count: number }
  | { kind: 'rename'; name: string }
  | { kind: 'delete'; name: string; notMerged: boolean }

function Row({
  entry,
  onSwitch,
  onRename,
  onDelete,
  onMerge,
}: {
  entry: BranchEntry
  onSwitch: () => void
  onRename: () => void
  onDelete: () => void
  onMerge: () => void
}) {
  const { t } = useTranslation()
  const locked = entry.current || entry.isDefault || entry.remoteOnly
  return (
    <li className="flex items-center gap-1" data-testid="branch-row" data-branch={entry.name}>
      <button
        type="button"
        onClick={onSwitch}
        aria-current={entry.current || undefined}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current]:bg-accent"
      >
        <GitBranch className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
        {entry.current && (
          <span className="text-xs text-muted-foreground">{t('gitView.branch.current')}</span>
        )}
        {entry.remoteOnly && (
          <span className="text-xs text-muted-foreground">{t('gitView.branch.remoteOnly')}</span>
        )}
      </button>
      {!entry.remoteOnly && (
        <>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('gitView.branch.rename')}
            title={t('gitView.branch.rename')}
            disabled={entry.isDefault && !entry.current}
            data-testid="branch-rename"
            onClick={onRename}
          >
            <Pencil className="size-3.5" aria-hidden />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('gitView.branch.merge')}
            title={t('gitView.branch.merge')}
            disabled={entry.current}
            data-testid="branch-merge"
            onClick={onMerge}
          >
            <GitMerge className="size-3.5" aria-hidden />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('gitView.branch.delete')}
            title={locked ? t('gitView.branch.protected') : t('gitView.branch.delete')}
            disabled={locked}
            data-testid="branch-delete"
            onClick={onDelete}
          >
            <Trash2 className="size-3.5" aria-hidden />
          </Button>
        </>
      )}
    </li>
  )
}

/** The branch menu of the bar (M6-08): switch, create, rename, delete; open changes are parked or taken along. */
export function BranchMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const branches = useGitStore((state) => state.overview?.branches)
  const changeCount = useGitStore((state) => state.changes.length)
  const store = useGitStore.getState
  const [filter, setFilter] = useState('')
  const [step, setStep] = useState<Step>({ kind: 'list' })
  const [name, setName] = useState('')
  const [failure, setFailure] = useState<CommitFailure | undefined>()
  const [busy, setBusy] = useState(false)
  const groups = useMemo(() => groupBranches(branches ?? [], filter), [branches, filter])

  const finish = () => {
    setStep({ kind: 'list' })
    setFilter('')
    setName('')
    setFailure(undefined)
    onClose()
  }
  const run = async (call: () => Promise<CommitFailure | undefined>, done: () => void) => {
    setBusy(true)
    setFailure(undefined)
    const problem = await call()
    setBusy(false)
    if (problem) setFailure(problem)
    else done()
  }
  /**
   * Asks Git itself whether there are open changes: the window's own list is read again after
   * every action and can be a moment behind, and a question about changes that are not there
   * would be a wrong one.
   */
  const askAboutChanges = async (target: string) => {
    const fresh = await unwrap(window.playwerk.git.changes()).catch(() => undefined)
    const count = fresh?.status === 'ok' ? fresh.changes.length : changeCount
    if (count > 0) setStep({ kind: 'changes', name: target, count })
    else void switchTo(target, 'park')
  }
  const switchTo = (target: string, changes: 'park' | 'carry') =>
    run(() => store().switchBranch(target, changes), finish)

  const listed = [...groups.standard, ...groups.recent, ...groups.other]
  const sections = [
    ['standard', groups.standard],
    ['recent', groups.recent],
    ['other', groups.other],
  ] as const

  return (
    <Dialog open={open} onOpenChange={(next) => !next && finish()}>
      <DialogContent data-testid="branch-menu">
        {step.kind === 'list' && (
          <>
            <DialogTitle className="font-display text-lg">{t('gitView.branch.menu')}</DialogTitle>
            <DialogDescription className="sr-only">{t('gitView.branch.filter')}</DialogDescription>
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={t('gitView.branch.filter')}
              aria-label={t('gitView.branch.filter')}
              data-testid="branch-filter"
              className="rounded-md border bg-background px-2 py-1 text-sm"
              autoFocus
            />
            <div className="flex min-h-0 flex-col gap-2 overflow-y-auto" data-testid="branch-list">
              {sections.map(
                ([key, entries]) =>
                  entries.length > 0 && (
                    <section key={key}>
                      <h3 className="px-2 text-xs font-medium text-muted-foreground">
                        {t(`gitView.branch.${key}`)}
                      </h3>
                      <ul>
                        {entries.map((entry) => (
                          <Row
                            key={entry.name}
                            entry={entry}
                            onSwitch={() => {
                              if (entry.current) return finish()
                              void askAboutChanges(entry.name)
                            }}
                            onRename={() => {
                              setName(entry.name)
                              setFailure(undefined)
                              setStep({ kind: 'rename', name: entry.name })
                            }}
                            onMerge={() => void run(() => store().mergeBranch(entry.name), finish)}
                            onDelete={() => {
                              setFailure(undefined)
                              setStep({ kind: 'delete', name: entry.name, notMerged: false })
                            }}
                          />
                        ))}
                      </ul>
                    </section>
                  ),
              )}
              {listed.length === 0 && <p className="px-2 text-sm text-muted-foreground">—</p>}
            </div>
            <div className="flex flex-col gap-2 border-t pt-3">
              <div className="flex gap-2">
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('gitView.branch.newName')}
                  aria-label={t('gitView.branch.newName')}
                  data-testid="branch-new-name"
                  className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-sm"
                />
                <Button
                  disabled={busy || name.trim() === ''}
                  data-testid="branch-create"
                  onClick={() => void run(() => store().createBranch(name.trim()), finish)}
                >
                  {t('gitView.branch.create')}
                </Button>
              </div>
              {failure && (
                <p className="text-sm text-destructive" data-testid="branch-error">
                  {failure.message}
                </p>
              )}
            </div>
          </>
        )}
        {step.kind === 'changes' && (
          <>
            <DialogTitle className="font-display text-lg">
              {t('gitView.branch.changesTitle')}
            </DialogTitle>
            <DialogDescription>
              {t('gitView.branch.changesText', { count: step.count, name: step.name })}
            </DialogDescription>
            <p className="text-sm text-muted-foreground">{t('gitView.branch.parkHint')}</p>
            <p className="text-sm text-muted-foreground">{t('gitView.branch.carryHint')}</p>
            {failure && (
              <p className="text-sm text-destructive" data-testid="branch-error">
                {failure.message}
              </p>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={() => setStep({ kind: 'list' })}>
                {t('gitView.branch.cancel')}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                data-testid="branch-carry"
                onClick={() => void switchTo(step.name, 'carry')}
              >
                {t('gitView.branch.carry')}
              </Button>
              <Button
                disabled={busy}
                data-testid="branch-park"
                onClick={() => void switchTo(step.name, 'park')}
              >
                {t('gitView.branch.park')}
              </Button>
            </DialogFooter>
          </>
        )}
        {step.kind === 'rename' && (
          <>
            <DialogTitle className="font-display text-lg">
              {t('gitView.branch.renameTitle', { name: step.name })}
            </DialogTitle>
            <DialogDescription className="sr-only">{t('gitView.branch.rename')}</DialogDescription>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-label={t('gitView.branch.newName')}
              data-testid="branch-rename-name"
              className="rounded-md border bg-background px-2 py-1 text-sm"
              autoFocus
            />
            {failure && (
              <p className="text-sm text-destructive" data-testid="branch-error">
                {failure.message}
              </p>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={() => setStep({ kind: 'list' })}>
                {t('gitView.branch.cancel')}
              </Button>
              <Button
                disabled={busy || name.trim() === ''}
                data-testid="branch-rename-confirm"
                onClick={() => void run(() => store().renameBranch(step.name, name.trim()), finish)}
              >
                {t('gitView.branch.rename')}
              </Button>
            </DialogFooter>
          </>
        )}
        {step.kind === 'delete' && (
          <>
            <DialogTitle className="font-display text-lg">
              {t('gitView.branch.deleteTitle', { name: step.name })}
            </DialogTitle>
            <DialogDescription>
              {step.notMerged
                ? t('gitView.branch.notMerged', { name: step.name })
                : t('gitView.branch.deleteText')}
            </DialogDescription>
            {failure && (
              <p className="text-sm text-destructive" data-testid="branch-error">
                {failure.message}
              </p>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={() => setStep({ kind: 'list' })}>
                {t('gitView.branch.cancel')}
              </Button>
              <Button
                variant="destructive"
                disabled={busy}
                data-testid="branch-delete-confirm"
                onClick={() => {
                  setBusy(true)
                  setFailure(undefined)
                  void store()
                    .deleteBranch(step.name, step.notMerged)
                    .then((problem) => {
                      setBusy(false)
                      if (!problem) return finish()
                      if (problem.message.startsWith('not-merged:')) {
                        setStep({ kind: 'delete', name: step.name, notMerged: true })
                      } else setFailure(problem)
                    })
                }}
              >
                {step.notMerged ? t('gitView.branch.deleteForce') : t('gitView.branch.delete')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
