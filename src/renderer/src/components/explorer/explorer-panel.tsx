import { useEffect, useState } from 'react'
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
import type { DragEvent } from 'react'
import { Button } from '@renderer/components/ui/button'
import { ResizeHandle } from '@renderer/components/ui/resize-handle'
import { clampSize } from '@renderer/lib/clamp-size'
import { Busy } from '@renderer/components/ui/spinner'
import { errorMessageKey } from '@renderer/lib/ipc'
import { useEditorStore } from '@renderer/stores/editor-store'
import { canDropInto, chosenPaths, useExplorerStore } from '@renderer/stores/explorer-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { EXPLORER_WIDTH_DEFAULT, EXPLORER_WIDTH_MIN } from '@shared/project'
import { ExplorerMenu } from './explorer-menu'
import { NameDialog, type NameAction } from './name-dialog'
import { TrashDialog } from './trash-dialog'
import { TreeRow } from './tree-row'

const parentDir = (path: string): string => path.split('/').slice(0, -1).join('/')

/** Copy with Option (macOS) or Ctrl, as in VS Code; otherwise a drop moves. */
const dropMode = (event: DragEvent): 'move' | 'copy' =>
  event.altKey || event.ctrlKey ? 'copy' : 'move'

/**
 * Tells the tree that something is dragged over `dir` ('' is the project): when the folder takes
 * it, the drop is allowed and the folder shows it; when not, nothing is allowed. Returns whether
 * a drag of the tree is going on at all (then the event does not go further up).
 */
function dragOverDir(event: DragEvent, dir: string): boolean {
  const state = useExplorerStore.getState()
  if (state.dragging.length === 0) return false
  event.stopPropagation()
  const mode = dropMode(event)
  if (canDropInto(state.dragging, dir, mode)) {
    event.preventDefault()
    event.dataTransfer.dropEffect = mode
    state.setDropTarget(dir)
  } else {
    state.setDropTarget(undefined)
  }
  return true
}

/** What an action on `path` applies to: everything chosen when `path` is part of it, else `path`. */
function pathsOf(path: string): string[] {
  const chosen = chosenPaths(useExplorerStore.getState())
  return chosen.includes(path) ? chosen : [path]
}

function dropInto(event: DragEvent, dir: string): void {
  const state = useExplorerStore.getState()
  if (state.dragging.length === 0) return
  event.preventDefault()
  event.stopPropagation()
  const paths = state.dragging
  state.endDrag()
  void state.transfer(paths, dir, dropMode(event))
}

function Level({
  dir,
  depth,
  onRename,
  onTrash,
}: {
  dir: string
  depth: number
  onRename: (path: string) => void
  onTrash: (paths: string[]) => void
}) {
  const { t } = useTranslation()
  const listing = useExplorerStore((state) => state.listings[dir])
  const expanded = useExplorerStore((state) => state.expanded)
  const selected = useExplorerStore((state) => state.selected)
  const selection = useExplorerStore((state) => state.selection)
  const dropTarget = useExplorerStore((state) => state.dropTarget)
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
              selected={
                selected === entry.path ||
                (selected !== undefined &&
                  selection.includes(selected) &&
                  selection.includes(entry.path))
              }
              dropTarget={entry.isDirectory && dropTarget === entry.path}
              state={git?.isRepo ? stateForPath(git.files, entry.path) : undefined}
              dirty={git?.dirtyDirs.includes(entry.path) ?? false}
              onToggle={() => void toggle(entry.path)}
              onPrefetch={() => prefetch(entry.path)}
              onSelect={(mode) => select(entry.path, mode)}
              onOpen={() => {
                setSection('editor')
                void openFile(entry.path)
              }}
              onRename={() => onRename(entry.path)}
              onTrash={() => onTrash(pathsOf(entry.path))}
              onClipboardKey={(key) => {
                if (key === 'c') setClipboard(pathsOf(entry.path), 'copy')
                else if (key === 'x') setClipboard(pathsOf(entry.path), 'cut')
                else void paste(entry.isDirectory ? entry.path : parentDir(entry.path))
              }}
              onDragStart={(event) => {
                const state = useExplorerStore.getState()
                const paths = pathsOf(entry.path)
                if (!chosenPaths(state).includes(entry.path)) state.select(entry.path)
                state.startDrag(paths)
                event.dataTransfer.effectAllowed = 'copyMove'
                event.dataTransfer.setData('text/plain', paths.join('\n'))
              }}
              onDragEnd={() => useExplorerStore.getState().endDrag()}
              // A file takes the drop for the folder it is in.
              onDragOver={(event) =>
                dragOverDir(event, entry.isDirectory ? entry.path : parentDir(entry.path))
              }
              onDrop={(event) =>
                dropInto(event, entry.isDirectory ? entry.path : parentDir(entry.path))
              }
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
  const selection = useExplorerStore((state) => state.selection)
  const dropTarget = useExplorerStore((state) => state.dropTarget)
  const listings = useExplorerStore((state) => state.listings)
  const error = useExplorerStore((state) => state.error)
  const refresh = useExplorerStore((state) => state.refresh)
  const reveal = useExplorerStore((state) => state.reveal)
  const [nameAction, setNameAction] = useState<NameAction>()
  const [trashPaths, setTrashPaths] = useState<string[]>()
  const storedWidth = useSettingsStore((state) => state.settings?.explorerWidth)
  const saveSettings = useSettingsStore((state) => state.update)
  const [dragWidth, setDragWidth] = useState<number>()
  const [windowWidth, setWindowWidth] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  // At most half the window; a narrow window shrinks the explorer without touching the saved value.
  const maxWidth = Math.max(EXPLORER_WIDTH_MIN, Math.floor(windowWidth / 2))
  const width = clampSize(
    dragWidth ?? storedWidth ?? EXPLORER_WIDTH_DEFAULT,
    EXPLORER_WIDTH_MIN,
    maxWidth,
  )

  const parentOf = (path: string): string => path.split('/').slice(0, -1).join('/')
  const entryOf = (path: string) =>
    listings[parentOf(path)]?.entries.find((entry) => entry.path === path)

  // New files go into the selected folder, or next to the selected file.
  const targetDir = (): string => {
    if (selected === undefined) return ''
    return entryOf(selected)?.isDirectory ? selected : parentOf(selected)
  }

  const chosen = chosenPaths({ selected, selection })
  const hasSelection = chosen.length > 0

  return (
    <aside
      className="relative flex shrink-0 flex-col border-r bg-card"
      style={{ width }}
      aria-label={t('explorer.title')}
      data-testid="explorer"
    >
      <ResizeHandle
        value={width}
        min={EXPLORER_WIDTH_MIN}
        max={maxWidth}
        defaultValue={EXPLORER_WIDTH_DEFAULT}
        label={t('explorer.resize')}
        testId="explorer-resize"
        onChange={setDragWidth}
        onCommit={(size) => {
          setDragWidth(size)
          void saveSettings({ explorerWidth: size }).then(() => setDragWidth(undefined))
        }}
      />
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
          disabled={chosen.length !== 1}
          onClick={() => selected && setNameAction({ type: 'rename', path: selected })}
        >
          <Pencil />
        </IconButton>
        <IconButton
          label={t('explorer.trash')}
          disabled={!hasSelection}
          onClick={() => setTrashPaths(chosen)}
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

      <ExplorerMenu onName={setNameAction} onTrash={setTrashPaths}>
        <div
          className={`min-h-0 flex-1 overflow-auto py-1 ${dropTarget === '' ? 'bg-accent/30 ring-1 ring-primary ring-inset' : ''}`}
          data-testid="explorer-scroll"
          // The empty part of the tree is the project folder.
          onDragOver={(event) => dragOverDir(event, '')}
          onDrop={(event) => dropInto(event, '')}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              useExplorerStore.getState().setDropTarget(undefined)
          }}
        >
          {!root && (
            <Busy label={t('explorer.loading')} className="px-3 py-2 text-muted-foreground" />
          )}
          {root && root.entries.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted-foreground">{t('explorer.empty')}</p>
          )}
          <ul role="tree" aria-label={t('explorer.tree')} aria-multiselectable>
            <Level
              dir=""
              depth={0}
              onRename={(path) => setNameAction({ type: 'rename', path })}
              onTrash={setTrashPaths}
            />
          </ul>
        </div>
      </ExplorerMenu>

      <GitFooter />

      <NameDialog action={nameAction} onClose={() => setNameAction(undefined)} />
      <TrashDialog paths={trashPaths} onClose={() => setTrashPaths(undefined)} />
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
