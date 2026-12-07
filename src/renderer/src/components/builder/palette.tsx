import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import type { ModuleEntry } from '@shared/modules'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { QUICK_MODULES, useBuilderStore } from '@renderer/stores/builder-store'
import { MODULE_MIME } from './dnd'

function Entry({
  name,
  description,
  onAdd,
}: {
  name: string
  description?: string
  onAdd: (name: string, as: 'task' | 'handler') => void
}) {
  const { t } = useTranslation()
  return (
    <li
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(MODULE_MIME, name)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm"
      data-testid="palette-entry"
      data-module={name}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-xs">{name}</p>
        {description && <p className="truncate text-xs text-muted-foreground">{description}</p>}
      </div>
      <Button
        size="sm"
        variant="outline"
        onClick={() => onAdd(name, 'task')}
        aria-label={t('builder.addTask', { name })}
        data-testid="palette-add-task"
      >
        <Plus aria-hidden />
        {t('builder.task')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => onAdd(name, 'handler')}
        aria-label={t('builder.addHandler', { name })}
        data-testid="palette-add-handler"
      >
        {t('builder.handler')}
      </Button>
    </li>
  )
}

/** The palette: modules to put into the flow, by clicking or dragging; searchable. */
export function Palette({ onAdd }: { onAdd: (name: string, as: 'task' | 'handler') => void }) {
  const { t } = useTranslation()
  const query = useBuilderStore((state) => state.query)
  const hits = useBuilderStore((state) => state.hits)
  const searching = useBuilderStore((state) => state.searching)
  const setQuery = useBuilderStore((state) => state.setQuery)
  const search = useBuilderStore((state) => state.search)

  // The search follows the typing after a short pause.
  useEffect(() => {
    const timer = setTimeout(() => void search(), 250)
    return () => clearTimeout(timer)
  }, [query, search])

  const shown: ModuleEntry[] = hits
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3" data-testid="palette">
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('builder.searchPlaceholder')}
        aria-label={t('builder.search')}
        className="h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
        data-testid="palette-search"
      />
      <p className="text-xs text-muted-foreground">{t('builder.paletteHint')}</p>
      <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-auto">
        {query.trim() === '' ? (
          QUICK_MODULES.map((name) => <Entry key={name} name={name} onAdd={onAdd} />)
        ) : searching && shown.length === 0 ? (
          <Busy label={t('builder.searching')} />
        ) : shown.length === 0 ? (
          <li className="text-sm text-muted-foreground" data-testid="palette-none">
            {t('builder.noModules')}
          </li>
        ) : (
          shown.map((hit) => (
            <Entry
              key={hit.name}
              name={hit.name}
              description={hit.shortDescription}
              onAdd={onAdd}
            />
          ))
        )}
      </ul>
    </div>
  )
}
