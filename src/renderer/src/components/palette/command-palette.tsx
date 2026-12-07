import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { File, Package, Search, Server, Terminal, Zap } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { collectCommands, type PaletteItem } from '@renderer/commands/registry'
import { usePaletteStore } from '@renderer/commands/palette-store'
import { rankItems } from '@renderer/commands/score'
import '@renderer/commands/builtin'
import { useOpenTerminal } from '@renderer/hooks/use-open-terminal'
import { cn } from '@renderer/lib/utils'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useModulesStore } from '@renderer/stores/modules-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'

const MAX_SHOWN = 60
const icons = { command: Zap, file: File, host: Server, module: Package } as const

/** The paths of the files of the project; read again each time the palette opens. */
function useFilePaths(open: boolean): string[] {
  const hasProject = useProjectStore((state) => state.project !== null)
  const [paths, setPaths] = useState<string[]>([])
  useEffect(() => {
    if (!open || !hasProject) return
    let alive = true
    void window.playwerk.workspace.paths().then((result) => {
      if (alive && result.ok) setPaths(result.value)
    })
    return () => {
      alive = false
    }
  }, [open, hasProject])
  return hasProject ? paths : []
}

/** Modules that fit the words typed, asked from the module index (from two letters on). */
function useModuleHits(open: boolean, query: string) {
  const [hits, setHits] = useState<PaletteItem[]>([])
  const { t } = useTranslation()
  useEffect(() => {
    const text = query.trim()
    if (!open || text.length < 2) {
      setHits([])
      return
    }
    let alive = true
    const timer = setTimeout(() => {
      void window.playwerk.modules
        .search({ query: text, type: 'module', limit: 6 })
        .then((result) => {
          if (!alive || !result.ok) return
          setHits(
            result.value.hits.map((hit) => ({
              id: `module:${hit.name}`,
              kind: 'module' as const,
              title: hit.name,
              category: t('palette.kind.module'),
              hint: hit.shortDescription,
              run: () => {
                useNavigationStore.getState().setSection('modules')
                void useModulesStore.getState().select(hit)
              },
            })),
          )
        })
    }, 150)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [open, query, t])
  return hits
}

/**
 * Cmd+K (Ctrl+K): one search over the actions of every area, the files of the project, the
 * servers of the inventory and the modules. What was used last stands first.
 */
export function CommandPalette() {
  const { t } = useTranslation()
  const open = usePaletteStore((state) => state.open)
  const query = usePaletteStore((state) => state.query)
  const recent = usePaletteStore((state) => state.recent)
  const setOpen = usePaletteStore((state) => state.setOpen)
  const setQuery = usePaletteStore((state) => state.setQuery)
  const run = usePaletteStore((state) => state.run)
  const openTerminal = useOpenTerminal()
  const inventory = useInventoryStore((state) => state.result)
  const paths = useFilePaths(open)
  const moduleHits = useModuleHits(open, query)
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)

  const items = useMemo<PaletteItem[]>(() => {
    if (!open) return []
    const commands = collectCommands()
    const files: PaletteItem[] = paths.map((path) => {
      const name = path.split('/').pop() ?? path
      const folder = path.slice(0, path.length - name.length).replace(/\/$/, '')
      return {
        id: `file:${path}`,
        kind: 'file',
        title: name,
        category: t('palette.kind.file'),
        ...(folder !== '' && { hint: folder }),
        run: () => {
          useNavigationStore.getState().setSection('editor')
          void useEditorStore.getState().openFile(path)
        },
      }
    })
    const hostNames = inventory?.status === 'ok' ? Object.keys(inventory.model.hosts) : []
    const hosts: PaletteItem[] = hostNames.flatMap((name) => [
      {
        id: `host:${name}`,
        kind: 'host' as const,
        title: t('palette.hostShow', { host: name }),
        category: t('palette.kind.host'),
        keywords: name,
        run: () => {
          useInventoryStore.getState().select({ kind: 'host', name })
          useNavigationStore.getState().setSection('inventory')
        },
      },
      {
        id: `terminal:${name}`,
        kind: 'host' as const,
        title: t('palette.hostTerminal', { host: name }),
        category: t('palette.kind.host'),
        keywords: `${name} ssh shell`,
        run: () => openTerminal(name),
      },
    ])
    return [...commands, ...hosts, ...files, ...moduleHits]
  }, [open, paths, inventory, moduleHits, openTerminal, t])

  const ranked = useMemo(
    () => rankItems(items, query, recent).slice(0, MAX_SHOWN),
    [items, query, recent],
  )
  const firstOther =
    query.trim() === '' ? ranked.findIndex((item) => !recent.includes(item.id)) : -1

  // The first entry is the chosen one again whenever what is shown changes.
  useEffect(() => setActive(0), [query, open])
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({ block: 'nearest' })
  }, [active, ranked])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(index + 1, ranked.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const item = ranked[active]
      if (item) run(item)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="top-[18%] max-w-xl -translate-y-0 gap-0 p-0"
        data-testid="command-palette"
        onKeyDown={onKeyDown}
      >
        <DialogTitle className="sr-only">{t('palette.title')}</DialogTitle>
        <DialogDescription className="sr-only">{t('palette.description')}</DialogDescription>
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('palette.placeholder')}
            spellCheck={false}
            role="combobox"
            aria-expanded
            aria-controls="palette-list"
            aria-activedescendant={ranked[active] ? `palette-item-${active}` : undefined}
            className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none"
            data-testid="palette-input"
          />
        </div>
        <ul
          ref={list}
          id="palette-list"
          role="listbox"
          aria-label={t('palette.title')}
          className="max-h-[50vh] overflow-auto py-1"
          data-testid="palette-list"
        >
          {ranked.length === 0 && (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground" role="presentation">
              {t('palette.none')}
            </li>
          )}
          {ranked.map((item, index) => {
            const Icon = item.id.startsWith('terminal:') ? Terminal : icons[item.kind]
            return (
              <li key={item.id} role="presentation">
                {query.trim() === '' && index === 0 && recent.includes(item.id) && (
                  <p className="pw-section-label px-3 pt-1 pb-0.5">{t('palette.recent')}</p>
                )}
                {index === firstOther && index > 0 && (
                  <p className="pw-section-label px-3 pt-2 pb-0.5">{t('palette.all')}</p>
                )}
                <button
                  type="button"
                  role="option"
                  id={`palette-item-${index}`}
                  aria-selected={index === active}
                  data-testid={`palette-item-${item.id}`}
                  onMouseMove={() => setActive(index)}
                  onClick={() => run(item)}
                  className={cn(
                    'flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm outline-none',
                    index === active && 'bg-accent text-accent-foreground',
                  )}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">
                    {item.title}
                    {item.hint && (
                      <span className="ml-2 text-xs text-muted-foreground">{item.hint}</span>
                    )}
                  </span>
                  {item.shortcut && (
                    <kbd className="rounded border px-1 text-[11px] text-muted-foreground">
                      {item.shortcut}
                    </kbd>
                  )}
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {item.category}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </DialogContent>
    </Dialog>
  )
}

/** Cmd+K (macOS) or Ctrl+K opens and closes the palette, wherever the focus is. */
export function useCommandPaletteShortcut(): void {
  useEffect(() => {
    const mac = /Mac/.test(navigator.platform)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || event.altKey || event.shiftKey) return
      if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return
      // In a terminal Ctrl+K belongs to the shell (kill to end of line); Cmd+K is free on a Mac.
      if (!mac && (event.target as HTMLElement | null)?.closest?.('.xterm')) return
      event.preventDefault()
      // Before the editor sees it: Monaco uses Cmd+K to start key sequences.
      event.stopPropagation()
      usePaletteStore.getState().toggle()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}
