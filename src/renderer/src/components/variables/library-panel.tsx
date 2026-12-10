import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleHelp, Search, TriangleAlert } from 'lucide-react'
import { hostsOfScope, type LibraryEntry } from '@shared/var-library'
import { titleOf } from '@shared/project-model/precedence-table'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/utils'
import { useEditorStore } from '@renderer/stores/editor-store'
import { ExportDialog } from './export-dialog'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useLibraryStore, visibleEntries, type LibraryFilter } from '@renderer/stores/library-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'

const FILTERS: LibraryFilter[] = ['all', 'role', 'inventory', 'undocumented', 'uncertain']

function Editor({ entry }: { entry: LibraryEntry }) {
  const { t } = useTranslation()
  const { saving, saved } = useLibraryStore()
  const [description, setDescription] = useState(entry.description)
  const [type, setType] = useState(entry.type ?? '')
  const [example, setExample] = useState(entry.example ?? '')
  const unchanged =
    description === entry.description &&
    type === (entry.type ?? '') &&
    example === (entry.example ?? '')

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        void useLibraryStore.getState().save(entry.name, { description, type, example })
      }}
      data-testid="library-form"
    >
      <label className="flex flex-col gap-1 text-sm">
        {t('library.description')}
        <textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={3}
          maxLength={4000}
          className="rounded-md border bg-background p-2 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
          data-testid="library-description"
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="flex items-center gap-2 text-sm">
          {t('library.type')}
          <input
            value={type}
            onChange={(event) => setType(event.target.value)}
            maxLength={64}
            className="w-28 rounded-md border bg-background px-2 py-1 text-sm"
            data-testid="library-type"
          />
        </label>
        {entry.kind !== 'role' && (
          <label className="flex items-center gap-2 text-sm">
            {t('library.example')}
            <input
              value={example}
              onChange={(event) => setExample(event.target.value)}
              maxLength={1000}
              className="w-48 rounded-md border bg-background px-2 py-1 text-sm"
              data-testid="library-example"
            />
          </label>
        )}
      </div>
      <p className="text-xs text-muted-foreground" data-testid="library-target">
        {t('library.target', {
          path:
            entry.kind === 'role' && entry.roles.length === 1
              ? `roles/${entry.roles[0]}/meta/argument_specs.yml`
              : 'docs/variables.yml',
        })}
      </p>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={saving || unchanged} data-testid="library-save">
          {t('library.save')}
        </Button>
        {saved?.status === 'ok' && (
          <span
            className="text-xs text-emerald-600 dark:text-emerald-400"
            data-testid="library-saved"
          >
            {t('library.saved', { path: saved.path })}
          </span>
        )}
        {saved?.status === 'invalid' && (
          <span role="alert" className="text-xs text-destructive" data-testid="library-error">
            {saved.message}
          </span>
        )}
      </div>
    </form>
  )
}

function Detail({ entry }: { entry: LibraryEntry }) {
  const { t } = useTranslation()
  const info = useLibraryStore((state) => state.info)
  const openFile = useEditorStore((state) => state.openFile)
  const setSection = useNavigationStore((state) => state.setSection)
  const inventory = useInventoryStore((state) =>
    state.result?.status === 'ok' ? state.result.model : undefined,
  )

  const hosts = useMemo(() => {
    if (!inventory || !info) return undefined
    const all = new Set<string>()
    let unknown = false
    for (const definition of info.definitions) {
      const reached = hostsOfScope(
        definition.scope.kind === 'role' || definition.scope.kind === 'play'
          ? { kind: definition.scope.kind }
          : definition.scope,
        inventory,
      )
      if (reached) for (const host of reached) all.add(host)
      else unknown = true
    }
    return { hosts: [...all].sort(), unknown }
  }, [inventory, info])

  const jump = (path: string, line: number) => {
    setSection('editor')
    void openFile(path, { line })
  }

  return (
    <div className="flex flex-col gap-4 p-4" data-testid="library-detail">
      <h2 className="font-mono text-lg">{entry.name}</h2>
      <Editor key={entry.name} entry={entry} />
      {entry.docComment && (
        <section>
          <h3 className="mb-1 text-sm font-medium">{t('library.docComment')}</h3>
          <p
            className="text-xs whitespace-pre-wrap text-muted-foreground"
            data-testid="library-doc"
          >
            {entry.docComment}
          </p>
        </section>
      )}
      {entry.default !== undefined && (
        <p className="text-xs text-muted-foreground">
          {t('library.default')}: <span className="font-mono">{entry.default}</span>
        </p>
      )}
      <section>
        <h3 className="mb-1 text-sm font-medium">
          {t('library.definitions')} ({info?.definitions.length ?? 0})
        </h3>
        <ul className="flex flex-col gap-1 text-xs" data-testid="library-definitions">
          {info?.definitions.map((definition, index) => (
            <li key={`${definition.path}:${definition.line}:${index}`}>
              <button
                type="button"
                className="font-mono text-primary hover:underline"
                onClick={() => jump(definition.path, definition.line)}
                data-testid="library-definition"
              >
                {definition.path}:{definition.line}
              </button>{' '}
              <span className="text-muted-foreground">{titleOf(definition.source)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="mb-1 text-sm font-medium">
          {t('library.usages')} ({info?.usages.length ?? 0})
        </h3>
        <ul className="flex flex-col gap-1 text-xs" data-testid="library-usages">
          {info?.usages.map((usage, index) => (
            <li key={`${usage.path}:${usage.line}:${index}`}>
              <button
                type="button"
                className="font-mono text-primary hover:underline"
                onClick={() => jump(usage.path, usage.line)}
                data-testid="library-usage"
              >
                {usage.path}:{usage.line}
              </button>{' '}
              <span className="text-muted-foreground">{usage.context}</span>
            </li>
          ))}
        </ul>
      </section>
      {hosts && (
        <section>
          <h3 className="mb-1 text-sm font-medium">{t('library.hosts')}</h3>
          <p className="text-xs" data-testid="library-hosts">
            {hosts.hosts.length > 0 ? hosts.hosts.join(', ') : t('library.noHosts')}
            {hosts.unknown && (
              <span className="text-muted-foreground"> · {t('library.hostsMore')}</span>
            )}
          </p>
        </section>
      )}
    </div>
  )
}

/** Every variable of the project with its description; undocumented ones stand out. */
export function LibraryPanel() {
  const { t } = useTranslation()
  const { library, loading, failed, search, filter, selected } = useLibraryStore()
  const { load, select, setSearch, setFilter } = useLibraryStore.getState()
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    const inventory = useInventoryStore.getState()
    void load()
    // The hosts a definition reaches come from the inventory.
    if (!inventory.result && !inventory.loading) void inventory.init()
  }, [load])

  const shown = useMemo(() => visibleEntries(library, search, filter), [library, search, filter])
  const current = library?.entries.find((entry) => entry.name === selected)
  const undocumented = library?.entries.filter((entry) => !entry.documented).length ?? 0

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="library-panel">
      <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2">
        <label className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('variables.search')}
            aria-label={t('variables.search')}
            className="rounded-md border bg-background py-1 pr-2 pl-7 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
            data-testid="library-search"
          />
        </label>
        <select
          value={filter}
          onChange={(event) => setFilter(event.target.value as LibraryFilter)}
          aria-label={t('library.filter')}
          className="rounded-md border bg-background px-2 py-1 text-sm"
          data-testid="library-filter"
        >
          {FILTERS.map((id) => (
            <option key={id} value={id}>
              {t(`library.filters.${id}`)}
            </option>
          ))}
        </select>
        {library && (
          <span className="text-xs text-muted-foreground" data-testid="library-count">
            {t('library.count', { count: library.entries.length, undocumented })}
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          onClick={() => setExporting(true)}
          data-testid="library-export"
        >
          {t('docsExport.open')}
        </Button>
        <ExportDialog open={exporting} onClose={() => setExporting(false)} />
      </div>
      {loading && !library && (
        <Busy label={t('variables.loading')} className="p-4 text-muted-foreground" />
      )}
      {failed && (
        <p role="alert" className="p-4 text-sm text-destructive">
          {t('variables.failed')}
        </p>
      )}
      {library?.problems.map((problem) => (
        <p
          key={problem.path}
          role="alert"
          className="flex items-center gap-2 border-b px-3 py-1.5 text-xs text-amber-600 dark:text-amber-400"
          data-testid="library-problem"
        >
          <TriangleAlert className="size-3.5" aria-hidden />
          {problem.path}: {problem.message}
        </p>
      ))}
      {library && (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(20rem,32rem)_1fr]">
          <div className="min-h-0 overflow-auto border-r" data-testid="library-list">
            {shown.length === 0 && (
              <p className="p-3 text-sm text-muted-foreground">{t('variables.none')}</p>
            )}
            <table className="w-full text-sm">
              <tbody>
                {shown.map((entry) => (
                  <tr
                    key={entry.name}
                    onClick={() => void select(entry.name)}
                    className={cn(
                      'cursor-pointer border-b align-top hover:bg-accent/50',
                      selected === entry.name && 'bg-accent',
                    )}
                    data-testid={`library-${entry.name}`}
                    data-documented={entry.documented}
                  >
                    <td className="px-3 py-1.5">
                      <p className="flex items-center gap-2 font-mono text-xs">
                        {entry.name}
                        {entry.uncertain && (
                          <CircleHelp
                            className="size-3.5 text-amber-600 dark:text-amber-400"
                            aria-label={t('variables.uncertain')}
                          />
                        )}
                        {!entry.documented && (
                          <span
                            className="rounded bg-amber-500/15 px-1.5 text-[11px] text-amber-700 dark:text-amber-300"
                            data-testid="library-undocumented"
                          >
                            {t('library.undocumented')}
                          </span>
                        )}
                      </p>
                      {entry.description && (
                        <p className="truncate text-xs text-muted-foreground">
                          {entry.description}
                        </p>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-xs text-muted-foreground">
                      {entry.type ?? ''}
                    </td>
                    <td className="px-2 py-1.5 text-xs text-muted-foreground">
                      {t(`library.kinds.${entry.kind}`)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="min-h-0 overflow-auto">
            {current ? (
              <Detail entry={current} />
            ) : (
              <p className="p-4 text-sm text-muted-foreground">{t('library.pick')}</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
