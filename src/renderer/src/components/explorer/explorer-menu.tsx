import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ClipboardPaste,
  Copy,
  FilePlus,
  FolderPlus,
  FolderSearch,
  Pencil,
  Scissors,
  Trash2,
  UserRoundPlus,
} from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@renderer/components/ui/context-menu'
import { useAppInfo } from '@renderer/hooks/use-app-info'
import { chosenPaths, useExplorerStore } from '@renderer/stores/explorer-store'
import type { NameAction } from './name-dialog'

/** What the menu was opened on: an entry of the tree, or (empty path) the project itself. */
interface MenuTarget {
  path: string
  isDirectory: boolean
}

const parentOf = (path: string): string => path.split('/').slice(0, -1).join('/')

/** What copy, cut and delete apply to: everything chosen when the entry is part of it, else the entry. */
function pathsOf(path: string): string[] {
  const chosen = chosenPaths(useExplorerStore.getState())
  return chosen.includes(path) ? chosen : [path]
}

/** A folder named `roles` is where roles live: it offers to create one. */
const isRolesFolder = (target: MenuTarget): boolean =>
  target.isDirectory && target.path.split('/').pop() === 'roles'

/**
 * The context menu of the file tree, as in VS Code: new file and folder, copy, cut, paste,
 * rename, delete, show in the file manager; on a `roles` folder also "new role".
 * It wraps the tree; the entry under the pointer is found by its `data-path`.
 */
export function ExplorerMenu({
  children,
  onName,
  onTrash,
}: {
  children: ReactNode
  onName: (action: NameAction) => void
  onTrash: (paths: string[]) => void
}) {
  const { t } = useTranslation()
  const info = useAppInfo()
  const [target, setTarget] = useState<MenuTarget>({ path: '', isDirectory: true })
  const clipboard = useExplorerStore((state) => state.clipboard)
  const setClipboard = useExplorerStore((state) => state.setClipboard)
  const paste = useExplorerStore((state) => state.paste)
  const reveal = useExplorerStore((state) => state.reveal)
  const select = useExplorerStore((state) => state.select)
  const [count, setCount] = useState(1)

  // New things go into the folder; for a file, into the folder it is in.
  const dir = target.isDirectory ? target.path : parentOf(target.path)
  const isProject = target.path === ''
  const revealLabel =
    info?.platform === 'darwin'
      ? t('explorer.menu.revealMac')
      : info?.platform === 'win32'
        ? t('explorer.menu.revealWindows')
        : t('explorer.menu.revealLinux')

  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onContextMenuCapture={(event) => {
          const row = (event.target as HTMLElement).closest<HTMLElement>('[data-path]')
          if (row) {
            const path = row.dataset['path'] ?? ''
            setTarget({ path, isDirectory: row.dataset['directory'] !== undefined })
            // A row inside the selection keeps it (the menu then applies to all of it).
            const state = useExplorerStore.getState()
            if (!chosenPaths(state).includes(path)) select(path)
            setCount(chosenPaths(useExplorerStore.getState()).length)
          } else {
            setTarget({ path: '', isDirectory: true })
            setCount(1)
          }
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent data-testid="explorer-menu">
        {isRolesFolder(target) && (
          <>
            <ContextMenuItem
              data-testid="menu-new-role"
              onSelect={() => onName({ type: 'role', dir: target.path })}
            >
              <UserRoundPlus className="size-4" aria-hidden />
              {t('explorer.menu.newRole')}
            </ContextMenuItem>
            <ContextMenuItem
              data-testid="menu-role-assistant"
              onSelect={() => onName({ type: 'assistant' })}
            >
              <UserRoundPlus className="size-4" aria-hidden />
              {t('roleAssistant.menu')}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem
          data-testid="menu-new-file"
          onSelect={() => onName({ type: 'create', kind: 'file', dir })}
        >
          <FilePlus className="size-4" aria-hidden />
          {t('explorer.newFile')}
        </ContextMenuItem>
        <ContextMenuItem
          data-testid="menu-new-folder"
          onSelect={() => onName({ type: 'create', kind: 'directory', dir })}
        >
          <FolderPlus className="size-4" aria-hidden />
          {t('explorer.newFolder')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          data-testid="menu-copy"
          disabled={isProject}
          onSelect={() => setClipboard(pathsOf(target.path), 'copy')}
        >
          <Copy className="size-4" aria-hidden />
          {t('explorer.menu.copy')}
        </ContextMenuItem>
        <ContextMenuItem
          data-testid="menu-cut"
          disabled={isProject}
          onSelect={() => setClipboard(pathsOf(target.path), 'cut')}
        >
          <Scissors className="size-4" aria-hidden />
          {t('explorer.menu.cut')}
        </ContextMenuItem>
        <ContextMenuItem
          data-testid="menu-paste"
          disabled={!clipboard}
          onSelect={() => void paste(dir)}
        >
          <ClipboardPaste className="size-4" aria-hidden />
          {t('explorer.menu.paste')}
        </ContextMenuItem>
        {!isProject && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              data-testid="menu-rename"
              disabled={count > 1}
              onSelect={() => onName({ type: 'rename', path: target.path })}
            >
              <Pencil className="size-4" aria-hidden />
              {t('explorer.rename')}
            </ContextMenuItem>
            <ContextMenuItem
              data-testid="menu-delete"
              onSelect={() => onTrash(pathsOf(target.path))}
            >
              <Trash2 className="size-4" aria-hidden />
              {t('explorer.menu.delete')}
            </ContextMenuItem>
          </>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem data-testid="menu-reveal" onSelect={() => void reveal(target.path)}>
          <FolderSearch className="size-4" aria-hidden />
          {revealLabel}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
