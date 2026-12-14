import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, Plus, Trash2 } from 'lucide-react'
import type { ModuleEntry } from '@shared/modules'
import { IconButton } from '@renderer/components/ui/icon-button'
import { Busy } from '@renderer/components/ui/spinner'
import { QUICK_MODULES, useBuilderStore } from '@renderer/stores/builder-store'
import type { Snippet } from '@shared/snippet'
import { useSnippetStore } from '@renderer/stores/snippet-store'
import { MODULE_MIME, ROLE_MIME, SNIPPET_MIME } from './dnd'
import { useProjectRoles } from '@renderer/hooks/use-project-roles'
import { loadRoleInfo, type RoleInfo } from '@renderer/lib/role-info'
import { useProjectStore } from '@renderer/stores/project-store'
import { useState } from 'react'

/** `ansible.builtin.copy` → the short name `copy` and the namespace `ansible.builtin`. */
function splitName(name: string): { short: string; namespace: string } {
  const cut = name.lastIndexOf('.')
  return cut < 0
    ? { short: name, namespace: '' }
    : { short: name.slice(cut + 1), namespace: name.slice(0, cut) }
}

/**
 * One entry of the palette, stacked so that the name has the whole width: the name with the
 * actions as small icons beside it, then what is below it (namespace, description) on the lines under.
 */
function EntryShell({
  title,
  className,
  testId,
  attributes,
  draggable,
  onDragStart,
  name,
  actions,
  children,
}: {
  title?: string
  className: string
  testId: string
  attributes?: Record<string, string>
  draggable?: boolean
  onDragStart?: (event: React.DragEvent) => void
  name: React.ReactNode
  actions: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <li
      draggable={draggable}
      onDragStart={onDragStart}
      title={title}
      className={`flex flex-col gap-0.5 rounded-md border px-2 py-1.5 text-sm ${className}`}
      data-testid={testId}
      {...attributes}
    >
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">{name}</div>
        {actions}
      </div>
      {children}
    </li>
  )
}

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
  const { short, namespace } = splitName(name)
  return (
    <EntryShell
      title={name}
      className=""
      testId="palette-entry"
      attributes={{ 'data-module': name }}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(MODULE_MIME, name)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      name={
        <p className="truncate font-mono text-xs" data-testid="palette-entry-name">
          {short}
        </p>
      }
      actions={
        <>
          <IconButton
            label={t('builder.addTask', { name })}
            onClick={() => onAdd(name, 'task')}
            testId="palette-add-task"
          >
            <Plus aria-hidden />
          </IconButton>
          <IconButton
            label={t('builder.addHandler', { name })}
            onClick={() => onAdd(name, 'handler')}
            testId="palette-add-handler"
          >
            <Bell aria-hidden />
          </IconButton>
        </>
      }
    >
      {namespace && (
        <p
          className="truncate text-[11px] text-muted-foreground"
          data-testid="palette-entry-namespace"
        >
          {namespace}
        </p>
      )}
      {description && (
        <p className="line-clamp-2 text-xs text-muted-foreground" title={description}>
          {description}
        </p>
      )}
    </EntryShell>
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
    <EntryShell
      title={name}
      className="border-teal-600/60"
      testId="role-entry"
      attributes={{ 'data-role': name }}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(ROLE_MIME, name)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      name={<p className="truncate">{name}</p>}
      actions={
        <IconButton
          label={t('builder.role.addNamed', { name })}
          onClick={() => onAdd(name)}
          testId="role-add"
        >
          <Plus aria-hidden />
        </IconButton>
      }
    >
      {info && (
        <p className="truncate text-xs text-muted-foreground">
          {t('builder.role.holds', { tasks: info.tasks, handlers: info.handlers })}
        </p>
      )}
    </EntryShell>
  )
}

export type ControlKind = 'block' | 'block-rescue' | 'handler'
const CONTROLS: ControlKind[] = ['block', 'block-rescue', 'handler']

/** Control flow: a block (with an error branch), and a handler for `notify`; put in by click. */
function ControlEntry({ kind, onAdd }: { kind: ControlKind; onAdd: (kind: ControlKind) => void }) {
  const { t } = useTranslation()
  const hint = t(`builder.control.${kind}Hint`)
  return (
    <EntryShell
      className="border-l-2 border-l-amber-500"
      testId="control-entry"
      attributes={{ 'data-control': kind }}
      name={<p className="truncate">{t(`builder.control.${kind}`)}</p>}
      actions={
        <IconButton
          label={t('builder.control.addNamed', { name: t(`builder.control.${kind}`) })}
          onClick={() => onAdd(kind)}
          testId="control-add"
        >
          <Plus aria-hidden />
        </IconButton>
      }
    >
      <p className="line-clamp-2 text-xs text-muted-foreground" title={hint}>
        {hint}
      </p>
    </EntryShell>
  )
}

function SnippetEntry({ snippet, onAdd }: { snippet: Snippet; onAdd: (snippet: Snippet) => void }) {
  const { t } = useTranslation()
  const remove = useSnippetStore((state) => state.remove)
  const detail = `${t(snippet.scope === 'team' ? 'snippets.team' : 'snippets.personal')}${snippet.description ? ` · ${snippet.description}` : ''}`
  return (
    <EntryShell
      title={snippet.name}
      className="border-dashed"
      testId="snippet-entry"
      attributes={{ 'data-snippet': snippet.id }}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(SNIPPET_MIME, snippet.id)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      name={<p className="truncate text-sm">{snippet.name}</p>}
      actions={
        <>
          <IconButton
            label={t('snippets.insertNamed', { name: snippet.name })}
            onClick={() => onAdd(snippet)}
            testId="snippet-insert"
          >
            <Plus aria-hidden />
          </IconButton>
          <IconButton
            label={t('snippets.delete', { name: snippet.name })}
            onClick={() => {
              if (window.confirm(t('snippets.deleteConfirm', { name: snippet.name })))
                void remove(snippet.id)
            }}
            testId="snippet-delete"
          >
            <Trash2 aria-hidden />
          </IconButton>
        </>
      }
    >
      <p className="line-clamp-2 text-xs text-muted-foreground" title={detail}>
        {detail}
      </p>
    </EntryShell>
  )
}

/** The palette: modules to put into the flow, by clicking or dragging; searchable. */
export function Palette({
  onAdd,
  onAddSnippet,
  onAddRole,
  onAddControl,
  onNewRole,
}: {
  onAdd: (name: string, as: 'task' | 'handler') => void
  onAddSnippet: (snippet: Snippet) => void
  onAddRole: (name: string) => void
  onAddControl: (kind: ControlKind) => void
  /** Asks for the name of a new role, makes it and puts it into the play. */
  onNewRole: () => void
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
        {needle === '' && (
          <li data-testid="role-new-entry">
            <button
              type="button"
              onClick={onNewRole}
              title={t('builder.role.newHint')}
              className="flex w-full items-center gap-1.5 rounded-md border border-dashed border-teal-600/60 px-2 py-1.5 text-left text-sm outline-none hover:bg-accent/50 focus-visible:ring-[2px] focus-visible:ring-ring/60"
              data-testid="role-new"
            >
              <Plus className="size-4 shrink-0" aria-hidden />
              {t('builder.role.new')}
            </button>
          </li>
        )}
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
