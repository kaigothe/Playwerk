import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ChangeKind, GitChange } from '@shared/git'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@renderer/components/ui/context-menu'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { unwrap } from '@renderer/lib/ipc'
import { cn } from '@renderer/lib/utils'
import { useGitStore } from '@renderer/stores/git-store'
import { openInEditor } from './open-in-editor'

/** Letter and colour of a kind of change; the letter says it, the colour only helps. */
const badge: Record<ChangeKind, { letter: string; className: string }> = {
  added: { letter: 'A', className: 'text-success' },
  modified: { letter: 'M', className: 'text-warning' },
  deleted: { letter: 'D', className: 'text-destructive' },
  renamed: { letter: 'R', className: 'text-info' },
  untracked: { letter: 'U', className: 'text-success' },
  conflicted: { letter: '!', className: 'text-destructive' },
}

/** The paths a discard has to touch: a rename takes back the old name, too. */
const pathsOf = (change: GitChange): string[] =>
  change.oldPath ? [change.path, change.oldPath] : [change.path]

function DiscardDialog({
  changes,
  onClose,
}: {
  changes: GitChange[] | undefined
  onClose: () => void
}) {
  const { t } = useTranslation()
  const discard = useGitStore((state) => state.discard)
  const [failed, setFailed] = useState(false)
  const fresh = changes?.some((change) => change.kind === 'untracked' || change.kind === 'added')
  return (
    <Dialog open={changes !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="discard-dialog">
        <DialogTitle className="font-display text-lg">{t('gitView.discard.title')}</DialogTitle>
        <DialogDescription>
          {changes?.length === 1
            ? t('gitView.discard.text', { name: changes[0]!.path })
            : t('gitView.discard.textMany', { count: changes?.length ?? 0 })}{' '}
          {fresh ? t('gitView.discard.trashNote') : t('gitView.discard.noUndo')}
        </DialogDescription>
        {failed && <p className="text-sm text-destructive">{t('gitView.discard.failed')}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('explorer.dialog.cancel')}
          </Button>
          <Button
            variant="destructive"
            data-testid="discard-confirm"
            onClick={() => {
              setFailed(false)
              void discard((changes ?? []).flatMap(pathsOf)).then(onClose, () => setFailed(true))
            }}
          >
            {t('gitView.discard.action')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Row({
  change,
  onDiscard,
}: {
  change: GitChange
  onDiscard: (changes: GitChange[]) => void
}) {
  const { t } = useTranslation()
  const selected = useGitStore((state) => state.selected === change.path)
  const checked = useGitStore((state) => !state.unchecked[change.path])
  const select = useGitStore((state) => state.select)
  const toggle = useGitStore((state) => state.toggle)
  const { letter, className } = badge[change.kind]
  const name = change.path.split('/').pop() ?? change.path
  const folder = change.path.slice(0, change.path.length - name.length)

  const run = (call: () => Promise<unknown>) => void call().catch(() => undefined)
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <li
          data-testid="change-row"
          data-path={change.path}
          data-kind={change.kind}
          data-selected={selected || undefined}
          className={cn(
            'flex items-center gap-2 px-3 py-1 text-sm',
            selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/40',
          )}
        >
          <input
            type="checkbox"
            checked={checked}
            onChange={() => toggle(change.path)}
            aria-label={t('gitView.changes.include', { name: change.path })}
            data-testid="change-check"
            className="size-4 shrink-0"
          />
          <button
            type="button"
            onClick={() => void select(change.path)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            data-testid="change-open"
            title={change.oldPath ? `${change.oldPath} → ${change.path}` : change.path}
          >
            <span className="min-w-0 flex-1 truncate">
              <span className="text-muted-foreground">{folder}</span>
              {name}
            </span>
            <span
              className={cn('w-4 shrink-0 text-center font-mono font-medium', className)}
              title={t(`gitView.kind.${change.kind}`)}
              data-testid="change-kind"
            >
              {letter}
            </span>
          </button>
          {change.kind === 'conflicted' && (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => openInEditor(change.path)}
                data-testid="change-conflict-open"
              >
                {t('gitView.changes.openInEditor')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => run(() => useGitStore.getState().markResolved([change.path]))}
                data-testid="change-resolved-button"
              >
                {t('gitView.conflict.markResolved')}
              </Button>
            </>
          )}
        </li>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {change.kind === 'conflicted' && (
          <ContextMenuItem
            onSelect={() => run(() => useGitStore.getState().markResolved([change.path]))}
            data-testid="change-resolved"
          >
            {t('gitView.conflict.markResolved')}
          </ContextMenuItem>
        )}
        <ContextMenuItem
          disabled={change.kind === 'deleted'}
          onSelect={() => openInEditor(change.path)}
        >
          {t('gitView.changes.openInEditor')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => run(() => navigator.clipboard.writeText(change.path))}>
          {t('gitView.changes.copyPath')}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={change.kind === 'deleted'}
          onSelect={() =>
            run(() => unwrap(window.playwerk.workspace.reveal({ path: change.path })))
          }
        >
          {t('gitView.changes.reveal')}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={change.kind !== 'untracked'}
          onSelect={() =>
            run(async () => {
              await unwrap(window.playwerk.git.ignore({ path: change.path }))
              await useGitStore.getState().load()
            })
          }
        >
          {t('gitView.changes.ignore')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => onDiscard([change])} data-testid="change-discard">
          {t('gitView.changes.discard')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

const EXPANDED_LIMIT = 100

/**
 * A folder with very many new files as one line (M6 follow-up): unticked, with the way to leave it
 * out of Git for good. It can be opened to look into it, up to a hundred files.
 */
function BulkRow({
  folder,
  paths,
  files,
  onDiscard,
}: {
  folder: string
  paths: string[]
  files: GitChange[]
  onDiscard: (changes: GitChange[]) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const unchecked = useGitStore((state) => state.unchecked)
  const toggleBulk = useGitStore((state) => state.toggleBulk)
  const ignoreFolder = useGitStore((state) => state.ignoreFolder)
  const ticked = paths.filter((path) => !unchecked[path]).length
  return (
    <li data-testid="bulk-row" data-folder={folder}>
      <div className="flex flex-wrap items-center gap-2 bg-muted/40 px-3 py-1.5 text-sm">
        <input
          type="checkbox"
          checked={ticked === paths.length}
          ref={(box) => {
            if (box) box.indeterminate = ticked > 0 && ticked < paths.length
          }}
          onChange={() => toggleBulk(folder)}
          aria-label={t('gitView.bulk.include', { name: folder })}
          data-testid="bulk-check"
          className="size-4 shrink-0"
        />
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-1 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          data-testid="bulk-toggle"
        >
          {open ? (
            <ChevronDown className="size-4" aria-hidden />
          ) : (
            <ChevronRight className="size-4" aria-hidden />
          )}
          <span className="min-w-0 flex-1 truncate font-medium">{folder}/</span>
          <span className="text-muted-foreground" data-testid="bulk-count">
            {t('gitView.bulk.count', { count: paths.length })}
          </span>
        </button>
        <Button
          size="sm"
          variant="outline"
          data-testid="bulk-ignore"
          title={t('gitView.bulk.ignoreHint')}
          onClick={() => {
            setFailed(false)
            void ignoreFolder(folder).catch(() => setFailed(true))
          }}
        >
          {t('gitView.bulk.ignore')}
        </Button>
        {failed && (
          <span className="w-full text-xs text-destructive">{t('gitView.bulk.failed')}</span>
        )}
        <p className="w-full text-xs text-muted-foreground">{t('gitView.bulk.hint')}</p>
      </div>
      {open && (
        <ul>
          {files.slice(0, EXPANDED_LIMIT).map((change) => (
            <Row key={change.path} change={change} onDiscard={onDiscard} />
          ))}
          {files.length > EXPANDED_LIMIT && (
            <li className="px-3 py-1 text-xs text-muted-foreground">
              {t('gitView.bulk.more', { count: files.length - EXPANDED_LIMIT })}
            </li>
          )}
        </ul>
      )}
    </li>
  )
}

/** The changed files with a tick each; what is ticked goes into the next commit (M6-06). */
export function ChangeList() {
  const { t } = useTranslation()
  const changes = useGitStore((state) => state.changes)
  const checkedCount = useGitStore(
    (state) => state.changes.filter((change) => !state.unchecked[change.path]).length,
  )
  const toggleAll = useGitStore((state) => state.toggleAll)
  const bulk = useGitStore((state) => state.bulk)
  const [discarding, setDiscarding] = useState<GitChange[] | undefined>()
  // Files of the big folders are not listed one by one, and "discard all" leaves them alone.
  const shown = useMemo(() => {
    const inBulk = new Set(bulk.flatMap((folder) => folder.paths))
    return changes.filter((change) => !inBulk.has(change.path))
  }, [changes, bulk])
  const unchecked = useGitStore((state) => state.unchecked)
  const shownChecked = shown.filter((change) => !unchecked[change.path]).length
  const byPath = useMemo(() => new Map(changes.map((change) => [change.path, change])), [changes])

  if (changes.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground" data-testid="changes-empty">
        {t('gitView.changes.none')}
      </p>
    )
  }
  return (
    <div className="flex min-h-40 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5 text-sm">
        <input
          type="checkbox"
          checked={shownChecked === shown.length}
          ref={(box) => {
            if (box) box.indeterminate = shownChecked > 0 && shownChecked < shown.length
          }}
          onChange={toggleAll}
          aria-label={t('gitView.changes.all')}
          data-testid="change-all"
          className="size-4"
        />
        <span className="flex-1 text-muted-foreground" data-testid="change-summary">
          {t('gitView.changes.summary', { checked: checkedCount, count: changes.length })}
        </span>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setDiscarding(shown)}
          disabled={shown.length === 0}
          data-testid="change-discard-all"
        >
          {t('gitView.changes.discardAll')}
        </Button>
      </div>
      <ul className="min-h-0 flex-1 overflow-auto" data-testid="change-list">
        {bulk.map((folder) => (
          <BulkRow
            key={folder.folder}
            folder={folder.folder}
            paths={folder.paths}
            files={folder.paths.flatMap((path) => byPath.get(path) ?? [])}
            onDiscard={setDiscarding}
          />
        ))}
        {[...shown]
          .sort((a, b) => Number(b.kind === 'conflicted') - Number(a.kind === 'conflicted'))
          .map((change) => (
            <Row key={change.path} change={change} onDiscard={setDiscarding} />
          ))}
      </ul>
      <DiscardDialog changes={discarding} onClose={() => setDiscarding(undefined)} />
    </div>
  )
}
