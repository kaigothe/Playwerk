import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  FilePlus,
  FolderPlus,
  FolderSearch,
  GitBranch,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { stateForPath } from '@shared/git-state'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { errorMessageKey } from '@renderer/lib/ipc'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { ExplorerMenu } from './explorer-menu'
import { NameDialog, type NameAction } from './name-dialog'
import { TrashDialog } from './trash-dialog'
import { TreeRow } from './tree-row'

function Level({
  dir,
  depth,
  onRename,
  onTrash,
}: {
  dir: string
  depth: number
  onRename: (path: string) => void
  onTrash: (path: string) => void
}) {
  const { t } = useTranslation()
  const listing = useExplorerStore((state) => state.listings[dir])
  const expanded = useExplorerStore((state) => state.expanded)
  const selected = useExplorerStore((state) => state.selected)
  const git = useExplorerStore((state) => state.git)
  const toggle = useExplorerStore((state) => state.toggle)
  const setClipboard = useExplorerStore((state) => state.setClipboard)
  const paste = useExplorerStore((state) => state.paste)
  const prefetch = useExplorerStore((state) => state.prefetch)
  const select = useExplorerStore((state) => state.select)
  const openFile = useEditorStore((state) => state.openFile)
  const setSection = useNavigationStore((state) => state.setSection)

  if (!listing) {
    return depth === 0 ? null : (
      <li
        role="none"
        className="py-1 text-xs text-muted-foreground"
        style={{ paddingLeft: `${depth * 0.875 + 1.75}rem` }}
      >
        <Busy label={t('explorer.loading')} />
      </li>
    )
  }

  return (
    <>
      {listing.entries.map((entry) => {
        const open = Boolean(expanded[entry.path])
        return (
          <FragmentRow key={entry.path}>
            <TreeRow
              entry={entry}
              depth={depth}
              expanded={open}
              selected={selected === entry.path}
              state={git?.isRepo ? stateForPath(git.files, entry.path) : undefined}
              dirty={git?.dirtyDirs.includes(entry.path) ?? false}
              onToggle={() => void toggle(entry.path)}
              onPrefetch={() => prefetch(entry.path)}
              onSelect={() => select(entry.path)}
              onOpen={() => {
                setSection('editor')
                void openFile(entry.path)
              }}
              onRename={() => onRename(entry.path)}
              onTrash={() => onTrash(entry.path)}
              onClipboardKey={(key) => {
                if (key === 'c') setClipboard(entry.path, 'copy')
                else if (key === 'x') setClipboard(entry.path, 'cut')
                else {
                  const parent = entry.path.split('/').slice(0, -1).join('/')
                  void paste(entry.isDirectory ? entry.path : parent)
                }
              }}
            />
            {entry.isDirectory && open && (
              <li role="none">
                <ul role="group">
                  <Level dir={entry.path} depth={depth + 1} onRename={onRename} onTrash={onTrash} />
                </ul>
              </li>
            )}
          </FragmentRow>
        )
      })}
      {listing.truncated && (
        <li role="none" className="px-3 py-1 text-xs text-muted-foreground">
          {t('explorer.truncated', { count: listing.entries.length })}
        </li>
      )}
    </>
  )
}

function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}

/** The project's file tree with Git state, and the actions on files. */
export function ExplorerPanel() {
  const { t } = useTranslation()
  const root = useExplorerStore((state) => state.listings[''])
  const selected = useExplorerStore((state) => state.selected)
  const listings = useExplorerStore((state) => state.listings)
  const error = useExplorerStore((state) => state.error)
  const refresh = useExplorerStore((state) => state.refresh)
  const reveal = useExplorerStore((state) => state.reveal)
  const [nameAction, setNameAction] = useState<NameAction>()
  const [trashPath, setTrashPath] = useState<string>()

  const parentOf = (path: string): string => path.split('/').slice(0, -1).join('/')
  const entryOf = (path: string) =>
    listings[parentOf(path)]?.entries.find((entry) => entry.path === path)

  // New files go into the selected folder, or next to the selected file.
  const targetDir = (): string => {
    if (selected === undefined) return ''
    return entryOf(selected)?.isDirectory ? selected : parentOf(selected)
  }

  const hasSelection = selected !== undefined

  return (
    <aside
      className="flex w-[248px] shrink-0 flex-col border-r bg-card"
      aria-label={t('explorer.title')}
      data-testid="explorer"
    >
      <div className="flex items-center gap-0.5 border-b px-2 py-1.5">
        <h2 className="pw-section-label mr-auto px-1">{t('explorer.title')}</h2>
        <IconButton
          label={t('explorer.newFile')}
          onClick={() => setNameAction({ type: 'create', kind: 'file', dir: targetDir() })}
        >
          <FilePlus />
        </IconButton>
        <IconButton
          label={t('explorer.newFolder')}
          onClick={() => setNameAction({ type: 'create', kind: 'directory', dir: targetDir() })}
        >
          <FolderPlus />
        </IconButton>
        <IconButton
          label={t('explorer.rename')}
          disabled={!hasSelection}
          onClick={() => selected && setNameAction({ type: 'rename', path: selected })}
        >
          <Pencil />
        </IconButton>
        <IconButton
          label={t('explorer.trash')}
          disabled={!hasSelection}
          onClick={() => setTrashPath(selected)}
        >
          <Trash2 />
        </IconButton>
        <IconButton label={t('explorer.reveal')} onClick={() => void reveal(selected ?? '')}>
          <FolderSearch />
        </IconButton>
        <IconButton label={t('explorer.refresh')} onClick={() => void refresh()}>
          <RefreshCw />
        </IconButton>
      </div>

      {error && (
        <p
          className="border-b px-3 py-2 text-xs text-destructive"
          role="alert"
          data-testid="explorer-error"
        >
          {t(errorMessageKey(error))}
        </p>
      )}

      <ExplorerMenu onName={setNameAction} onTrash={setTrashPath}>
        <div className="min-h-0 flex-1 overflow-auto py-1" data-testid="explorer-scroll">
          {!root && (
            <Busy label={t('explorer.loading')} className="px-3 py-2 text-muted-foreground" />
          )}
          {root && root.entries.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted-foreground">{t('explorer.empty')}</p>
          )}
          <ul role="tree" aria-label={t('explorer.tree')}>
            <Level
              dir=""
              depth={0}
              onRename={(path) => setNameAction({ type: 'rename', path })}
              onTrash={setTrashPath}
            />
          </ul>
        </div>
      </ExplorerMenu>

      <GitFooter />

      <NameDialog action={nameAction} onClose={() => setNameAction(undefined)} />
      <TrashDialog path={trashPath} onClose={() => setTrashPath(undefined)} />
    </aside>
  )
}

/** Branch and number of changed files at the foot of the tree, as in the mockup. */
function GitFooter() {
  const { t } = useTranslation()
  const git = useExplorerStore((state) => state.git)
  if (!git?.isRepo || !git.branch) return null
  const changed = Object.values(git.files).filter((state) => state !== 'ignored').length
  return (
    <div
      className="flex items-center gap-1.5 border-t px-3.5 py-2.5 text-xs text-muted-foreground"
      data-testid="explorer-git"
    >
      <GitBranch className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {changed > 0
          ? t('git.footerChanged', { branch: git.branch, count: changed })
          : t('git.footerClean', { branch: git.branch })}
      </span>
    </div>
  )
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
    >
      {children}
    </Button>
  )
}
