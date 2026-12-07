import type { DragEvent, KeyboardEvent, MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  Link2,
  Lock,
  Server,
  Settings,
  type LucideIcon,
} from 'lucide-react'
import type { EntryKind, FileEntry, GitFileState } from '@shared/workspace'
import { cn } from '@renderer/lib/utils'
import { GitBadge } from './git-badge'

const icons: Record<EntryKind, LucideIcon> = {
  playbook: FileCode2,
  inventory: Server,
  role: Boxes,
  vault: Lock,
  template: FileText,
  config: Settings,
  directory: Folder,
  file: File,
}

interface TreeRowProps {
  entry: FileEntry
  depth: number
  expanded: boolean
  selected: boolean
  state: GitFileState | undefined
  /** The folder has something changed somewhere below it. */
  dirty: boolean
  onToggle: () => void
  /** The pointer or focus is on the row: read a folder ahead of its opening. */
  onPrefetch?: () => void
  /** Chosen alone, as a range (Shift) or added or removed (Cmd/Ctrl); only a single choice opens the entry. */
  onSelect: (mode: 'single' | 'range' | 'toggle') => void
  /** A file was chosen: open it in the editor. */
  onOpen: () => void
  onRename: () => void
  onTrash: () => void
  /** Copy, cut or paste with the keyboard (Cmd or Ctrl with C, X, V). */
  onClipboardKey: (key: 'c' | 'x' | 'v') => void
  /** A folder the pointer is over while dragging, and would take the drop. */
  dropTarget?: boolean
  onDragStart?: (event: DragEvent) => void
  onDragEnd?: () => void
  onDragOver?: (event: DragEvent) => void
  onDrop?: (event: DragEvent) => void
}

export function TreeRow({
  entry,
  depth,
  expanded,
  selected,
  state,
  dirty,
  onToggle,
  onPrefetch,
  onSelect,
  onOpen,
  onRename,
  onTrash,
  onClipboardKey,
  dropTarget,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: TreeRowProps) {
  const { t } = useTranslation()
  const Icon = entry.isDirectory
    ? expanded
      ? FolderOpen
      : Folder
    : entry.isSymlink
      ? Link2
      : icons[entry.kind]
  const kindLabel = entry.isSymlink ? t('explorer.symlink') : t(`explorer.kind.${entry.kind}`)

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'F2') {
      event.preventDefault()
      onRename()
    } else if (
      (event.metaKey || event.ctrlKey) &&
      ['c', 'x', 'v'].includes(event.key.toLowerCase())
    ) {
      event.preventDefault()
      onClipboardKey(event.key.toLowerCase() as 'c' | 'x' | 'v')
    } else if (event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)) {
      event.preventDefault()
      onTrash()
    } else if (event.key === 'Enter' && !entry.isDirectory) {
      event.preventDefault()
      onOpen()
    } else if (event.key === 'ArrowRight' && entry.isDirectory && !expanded) {
      event.preventDefault()
      onToggle()
    } else if (event.key === 'ArrowLeft' && entry.isDirectory && expanded) {
      event.preventDefault()
      onToggle()
    }
  }

  return (
    <li role="none">
      <button
        type="button"
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={selected}
        aria-expanded={entry.isDirectory ? expanded : undefined}
        data-testid={`row-${entry.path}`}
        data-path={entry.path}
        data-directory={entry.isDirectory || undefined}
        data-kind={entry.kind}
        draggable
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onClick={(event: MouseEvent) => {
          // Shift and Cmd/Ctrl choose several; they do not open or close anything.
          if (event.shiftKey) return onSelect('range')
          if (event.metaKey || event.ctrlKey) return onSelect('toggle')
          onSelect('single')
          if (entry.isDirectory) onToggle()
          else onOpen()
        }}
        onKeyDown={onKeyDown}
        onMouseEnter={entry.isDirectory ? onPrefetch : undefined}
        onFocus={entry.isDirectory ? onPrefetch : undefined}
        className={cn(
          'flex w-full items-center gap-1.5 border-l-2 py-[3px] pr-3 text-left text-[13px] outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60',
          selected ? 'pw-active-row' : 'border-transparent text-foreground-soft hover:bg-accent/40',
          state === 'ignored' && 'text-muted-foreground',
          dropTarget && 'bg-accent ring-1 ring-primary ring-inset',
        )}
        style={{ paddingLeft: `${depth * 0.875 + 0.5}rem` }}
      >
        {entry.isDirectory ? (
          expanded ? (
            <ChevronDown className="size-3.5 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" aria-hidden />
          )
        ) : (
          <span className="size-3.5 shrink-0" aria-hidden />
        )}
        <Icon
          className={cn(
            'size-4 shrink-0',
            entry.kind !== 'file' && entry.kind !== 'directory' && 'text-primary',
          )}
          aria-hidden
        />
        <span className="truncate" title={entry.name}>
          {entry.name}
        </span>
        <span className="sr-only">{kindLabel}</span>
        {entry.kind === 'vault' && !entry.isDirectory && (
          <span className="pw-badge-warning" aria-hidden>
            {t('explorer.vaultBadge')}
          </span>
        )}
        {entry.isDirectory && dirty && (
          <span
            className="ml-auto size-1.5 shrink-0 rounded-full bg-primary"
            title={t('git.dirtyFolder')}
            aria-label={t('git.dirtyFolder')}
            data-testid="dirty-dot"
          />
        )}
        {state && !entry.isDirectory && <GitBadge state={state} />}
        {state && entry.isDirectory && (state === 'untracked' || state === 'ignored') && (
          <GitBadge state={state} />
        )}
      </button>
    </li>
  )
}
