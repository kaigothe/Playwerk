import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import type { ModuleEntry } from '@shared/modules'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { QUICK_MODULES, useBuilderStore } from '@renderer/stores/builder-store'
import type { Snippet } from '@shared/snippet'
import { useSnippetStore } from '@renderer/stores/snippet-store'
import { MODULE_MIME, ROLE_MIME, SNIPPET_MIME } from './dnd'
import { useProjectRoles } from '@renderer/hooks/use-project-roles'
import { loadRoleInfo, type RoleInfo } from '@renderer/lib/role-info'
import { useProjectStore } from '@renderer/stores/project-store'
import { useState } from 'react'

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

/** A role of the project: its name and what it holds; put into the play's `roles:` by click or drag. */
function RoleEntry({ name, onAdd }: { name: string; onAdd: (name: string) => void }) {
  const { t } = useTranslation()
  const project = useProjectStore((state) => state.project?.path)
  const [info, setInfo] = useState<RoleInfo>()
  useEffect(() => {
    if (!project) return
    let current = true
    void loadRoleInfo(project, name).then((loaded) => current && setInfo(loaded))
    return () => {
      current = false
    }
  }, [project, name])
  return (
    <li
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(ROLE_MIME, name)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      className="flex items-center gap-2 rounded-md border border-teal-600/60 px-2 py-1.5 text-sm"
      data-testid="role-entry"
      data-role={name}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate">{name}</p>
        {info && (
          <p className="truncate text-xs text-muted-foreground">
            {t('builder.role.holds', { tasks: info.tasks, handlers: info.handlers })}
          </p>
        )}
      </div>
      <Button
        size="sm"
        variant="outline"
        onClick={() => onAdd(name)}
        aria-label={t('builder.role.addNamed', { name })}
        data-testid="role-add"
      >
        <Plus aria-hidden />
        {t('builder.role.add')}
      </Button>
    </li>
  )
}

export type ControlKind = 'block' | 'block-rescue' | 'handler'
const CONTROLS: ControlKind[] = ['block', 'block-rescue', 'handler']

/** Control flow: a block (with an error branch), and a handler for `notify`; put in by click. */
function ControlEntry({ kind, onAdd }: { kind: ControlKind; onAdd: (kind: ControlKind) => void }) {
  const { t } = useTranslation()
  return (
    <li
      className="flex items-center gap-2 rounded-md border border-l-2 border-l-amber-500 px-2 py-1.5 text-sm"
      data-testid="control-entry"
      data-control={kind}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate">{t(`builder.control.${kind}`)}</p>
        <p className="truncate text-xs text-muted-foreground">{t(`builder.control.${kind}Hint`)}</p>
      </div>
      <Button
        size="sm"
        variant="outline"
        onClick={() => onAdd(kind)}
        aria-label={t('builder.control.addNamed', { name: t(`builder.control.${kind}`) })}
        data-testid="control-add"
      >
        <Plus aria-hidden />
        {t('builder.control.add')}
      </Button>
    </li>
  )
}

function SnippetEntry({ snippet, onAdd }: { snippet: Snippet; onAdd: (snippet: Snippet) => void }) {
  const { t } = useTranslation()
  const remove = useSnippetStore((state) => state.remove)
  return (
    <li
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(SNIPPET_MIME, snippet.id)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      className="flex items-center gap-2 rounded-md border border-dashed px-2 py-1.5 text-sm"
      data-testid="snippet-entry"
      data-snippet={snippet.id}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{snippet.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {t(snippet.scope === 'team' ? 'snippets.team' : 'snippets.personal')}
          {snippet.description && ` · ${snippet.description}`}
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        onClick={() => onAdd(snippet)}
        aria-label={t('snippets.insertNamed', { name: snippet.name })}
        data-testid="snippet-insert"
      >
        <Plus aria-hidden />
        {t('snippets.insert')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t('snippets.delete', { name: snippet.name })}
        onClick={() => {
          if (window.confirm(t('snippets.deleteConfirm', { name: snippet.name })))
            void remove(snippet.id)
        }}
        data-testid="snippet-delete"
      >
        <Trash2 aria-hidden />
      </Button>
    </li>
  )
}

/** The palette: modules to put into the flow, by clicking or dragging; searchable. */
export function Palette({
  onAdd,
  onAddSnippet,
  onAddRole,
  onAddControl,
}: {
  onAdd: (name: string, as: 'task' | 'handler') => void
  onAddSnippet: (snippet: Snippet) => void
  onAddRole: (name: string) => void
  onAddControl: (kind: ControlKind) => void
}) {
  const { t } = useTranslation()
  const roles = useProjectRoles()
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

  const snippets = useSnippetStore((state) => state.list?.snippets) ?? []
  const needle = query.trim().toLowerCase()
  const matching = snippets.filter(
    (snippet) =>
      needle === '' || `${snippet.name} ${snippet.description}`.toLowerCase().includes(needle),
  )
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
        {needle === '' &&
          CONTROLS.map((kind) => <ControlEntry key={kind} kind={kind} onAdd={onAddControl} />)}
        {roles
          .filter((role) => needle === '' || role.toLowerCase().includes(needle))
          .map((role) => (
            <RoleEntry key={role} name={role} onAdd={onAddRole} />
          ))}
        {matching.map((snippet) => (
          <SnippetEntry key={snippet.id} snippet={snippet} onAdd={onAddSnippet} />
        ))}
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
