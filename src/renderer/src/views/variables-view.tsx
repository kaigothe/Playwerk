import { lazy, Suspense, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleHelp, Lock, RefreshCw, Search, SquareTerminal, Zap } from 'lucide-react'
import { compareValue, isMagicVariable, type Comparison } from '@shared/live'
import { titleOf } from '@shared/project-model/precedence-table'
import type { ResolvedVariable } from '@shared/project-model/precedence'
import type { VarDefinition } from '@shared/project-model/types'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { ComparePanel } from '@renderer/components/variables/compare-panel'
import { CleanupPanel } from '@renderer/components/variables/cleanup-panel'
import { LibraryPanel } from '@renderer/components/variables/library-panel'
import { ComparisonBadge, FactsPanel, LiveValue } from '@renderer/components/variables/live-parts'
import { useOpenTerminal } from '@renderer/hooks/use-open-terminal'
import { cn } from '@renderer/lib/utils'
import { useEditorStore } from '@renderer/stores/editor-store'
import { buildProvenanceGraph } from '@shared/project-model/graph'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { resolutionOf, useVariablesStore } from '@renderer/stores/variables-store'
import { useVaultStore } from '@renderer/stores/vault-store'

// The graph (React Flow, ELK) is loaded when the tab is first opened, not with the window.
const GraphPanel = lazy(() =>
  import('@renderer/components/variables/graph-panel').then((m) => ({ default: m.GraphPanel })),
)

function valueText(definition: VarDefinition, encrypted: string): string {
  return definition.certainty === 'encrypted' ? encrypted : definition.value
}

/** How the static reading of a variable compares with what Ansible reports; undefined while nothing is loaded. */
function compareWith(
  variable: ResolvedVariable,
  live: Record<string, unknown> | undefined,
): Comparison | undefined {
  if (!live) return undefined
  if (!Object.hasOwn(live, variable.name)) return 'static-only'
  const winner = variable.winner
  return compareValue(
    winner.value,
    winner.isExpression,
    winner.certainty === 'encrypted',
    live[variable.name],
  )
}

function JumpLink({ definition }: { definition: VarDefinition }) {
  const { t } = useTranslation()
  const openFile = useEditorStore((state) => state.openFile)
  const setSection = useNavigationStore((state) => state.setSection)
  return (
    <button
      type="button"
      onClick={() => {
        setSection('editor')
        void openFile(definition.path, { line: definition.line })
      }}
      className="font-mono text-xs text-primary hover:underline"
      title={t('variables.open', { path: definition.path, line: definition.line })}
      data-testid="variable-jump"
    >
      {definition.path}:{definition.line}
    </button>
  )
}

function Uncertain({ variable }: { variable: ResolvedVariable }) {
  const { t } = useTranslation()
  if (!variable.uncertain) return null
  return (
    <span
      className="inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400"
      title={t('variables.uncertainHint')}
      data-testid="variable-uncertain"
    >
      <CircleHelp className="size-3.5" aria-hidden />
      {t('variables.uncertain')}
    </span>
  )
}

function Detail({
  variable,
  live,
}: {
  variable: ResolvedVariable
  live: Record<string, unknown> | undefined
}) {
  const { t } = useTranslation()
  const comparison = compareWith(variable, live)
  const definitions = [variable.winner, ...variable.overridden]
  return (
    <div className="flex flex-col gap-3 p-4" data-testid="variable-detail">
      <div className="flex items-center gap-3">
        <h2 className="font-mono text-lg">{variable.name}</h2>
        <Uncertain variable={variable} />
      </div>
      {variable.dependsOn.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="variable-depends">
          {t('variables.dependsOn')}:{' '}
          <span className="font-mono">{variable.dependsOn.join(', ')}</span>
        </p>
      )}
      {live && (
        <section className="rounded-md border p-2 text-sm" data-testid="live-detail">
          <p className="flex items-center gap-2">
            <span className="font-medium">{t('variables.liveValue')}</span>
            {comparison && <ComparisonBadge comparison={comparison} />}
          </p>
          {Object.hasOwn(live, variable.name) ? (
            <LiveValue name={variable.name} value={live[variable.name]} />
          ) : (
            <p className="text-xs text-muted-foreground">{t('variables.notInLive')}</p>
          )}
        </section>
      )}
      <ol className="flex flex-col gap-2">
        {definitions.map((definition, index) => (
          <li
            key={`${definition.path}:${definition.line}:${index}`}
            className={cn(
              'rounded-md border p-2 text-sm',
              index === 0 && 'border-primary bg-primary/5',
            )}
            data-testid="definition"
            data-winner={index === 0}
          >
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{titleOf(definition.source)}</span>
              {index === 0 ? (
                <span className="rounded bg-primary px-1.5 text-xs text-primary-foreground">
                  {t('variables.wins')}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">{t('variables.covered')}</span>
              )}
              {definition.certainty === 'dynamic' && (
                <span className="text-xs text-amber-600 dark:text-amber-400">
                  {definition.reason}
                </span>
              )}
            </p>
            <p className="font-mono text-xs break-all">
              {definition.certainty === 'encrypted' ? (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Lock className="size-3" aria-hidden />
                  {t('variables.encrypted')}
                </span>
              ) : (
                valueText(definition, t('variables.encrypted'))
              )}
            </p>
            <JumpLink definition={definition} />
          </li>
        ))}
      </ol>
      {variable.reasons.length > 0 && (
        <section>
          <h3 className="mb-1 text-sm font-medium">{t('variables.why')}</h3>
          <ul
            className="list-disc pl-5 text-xs text-muted-foreground"
            data-testid="variable-reasons"
          >
            {variable.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** Where the variables of a server come from: the winner of each, and what it covers. */
export function VariablesView() {
  const { t } = useTranslation()
  const openTerminal = useOpenTerminal()
  const project = useProjectStore((state) => state.project)
  const path = project?.path
  const {
    host,
    result,
    loading,
    failed,
    search,
    onlyOverridden,
    onlyUncertain,
    selected,
    live,
    liveLoading,
    liveFailed,
    tab,
  } = useVariablesStore()
  const {
    begin,
    choose,
    reload,
    select,
    setSearch,
    setOnlyOverridden,
    setOnlyUncertain,
    loadLive,
    setTab,
  } = useVariablesStore.getState()
  const inventory = useInventoryStore((state) =>
    state.result?.status === 'ok' ? state.result.model : undefined,
  )
  const askVault = useVaultStore((state) => state.ask)
  const vaultIds = useVaultStore((state) => state.status?.ids)

  // The hosts come from the inventory; reading it is the inventory area's job, started here when needed.
  useEffect(() => {
    if (!path) return
    begin(path)
    const store = useInventoryStore.getState()
    store.begin(path)
    if (!store.result && !store.loading) void store.init()
  }, [path, begin])

  const hosts = useMemo(() => Object.keys(inventory?.hosts ?? {}).sort(), [inventory])
  // Pick the first host when there is none yet.
  useEffect(() => {
    if (!host && hosts.length > 0) void choose(hosts[0]!)
  }, [host, hosts, choose])

  const resolution = resolutionOf(result)
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (resolution?.variables ?? []).filter(
      (variable) =>
        (term === '' || variable.name.toLowerCase().includes(term)) &&
        (!onlyOverridden || variable.overridden.length > 0) &&
        (!onlyUncertain || variable.uncertain),
    )
  }, [resolution, search, onlyOverridden, onlyUncertain])
  const current = resolution?.variables.find((variable) => variable.name === selected)
  // The graph shows the chosen variable, or the filtered ones, or all of them (then one line per place).
  const filtered = search.trim() !== '' || onlyOverridden || onlyUncertain
  const graph = useMemo(
    () =>
      resolution
        ? buildProvenanceGraph(resolution, current ? [current] : filtered ? shown : undefined)
        : { host: '', sources: [], variables: [], edges: [], detailed: false },
    [resolution, current, filtered, shown],
  )
  const liveVars = live?.status === 'ok' ? live.live.vars : undefined
  // What only Ansible knows: variables it reports that no file of the project explains.
  const liveOnly = useMemo(() => {
    if (!liveVars || !resolution) return []
    const known = new Set(resolution.variables.map((variable) => variable.name))
    const term = search.trim().toLowerCase()
    return Object.keys(liveVars)
      .filter(
        (name) =>
          !known.has(name) &&
          !isMagicVariable(name) &&
          (term === '' || name.toLowerCase().includes(term)) &&
          !onlyOverridden &&
          !onlyUncertain,
      )
      .sort()
  }, [liveVars, resolution, search, onlyOverridden, onlyUncertain])

  if (!project) {
    return (
      <section className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
        {t('inventory.noProject')}
      </section>
    )
  }

  return (
    <section className="flex h-full min-w-0 flex-col" aria-label={t('nav.variables')}>
      <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2">
        <h1 className="font-display text-lg">{t('nav.variables')}</h1>
        {tab !== 'library' && tab !== 'cleanup' && (
          <>
            <label className="flex items-center gap-2 text-sm">
              {t('variables.host')}
              <select
                value={host ?? ''}
                onChange={(event) => void choose(event.target.value)}
                className="rounded-md border bg-background px-2 py-1 text-sm"
                data-testid="variables-host"
              >
                {hosts.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </select>
            </label>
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
                data-testid="variables-search"
              />
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={onlyOverridden}
                onChange={(event) => setOnlyOverridden(event.target.checked)}
                data-testid="variables-only-overridden"
              />
              {t('variables.onlyOverridden')}
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={onlyUncertain}
                onChange={(event) => setOnlyUncertain(event.target.checked)}
                data-testid="variables-only-uncertain"
              />
              {t('variables.onlyUncertain')}
            </label>
          </>
        )}
        <div role="tablist" className="flex rounded-md border text-sm">
          {(['variables', 'graph', 'facts', 'library', 'compare', 'cleanup'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'px-2.5 py-1 first:rounded-l-md last:rounded-r-md',
                tab === id ? 'bg-accent font-medium' : 'text-muted-foreground',
              )}
              data-testid={`variables-tab-${id}`}
            >
              {t(`variables.tab.${id}`)}
            </button>
          ))}
        </div>
        {tab === 'variables' && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadLive()}
            disabled={!host || liveLoading}
            title={t('variables.liveHint')}
            data-testid="variables-live"
          >
            <Zap className={liveLoading ? 'animate-pulse' : undefined} aria-hidden />
            {live?.status === 'ok' ? t('variables.liveRefresh') : t('variables.liveLoad')}
          </Button>
        )}
        {tab !== 'library' && tab !== 'cleanup' && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => host && openTerminal(host)}
            disabled={!host}
            data-testid="variables-terminal"
          >
            <SquareTerminal aria-hidden />
            {t('terminal.open')}
          </Button>
        )}
        {tab !== 'library' && tab !== 'cleanup' && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void reload()}
            disabled={!host || loading}
            data-testid="variables-reload"
          >
            <RefreshCw className={loading ? 'animate-spin' : undefined} aria-hidden />
            {t('inventory.reload')}
          </Button>
        )}
      </div>

      {tab === 'variables' && liveLoading && (
        <Busy
          label={t('variables.liveLoading')}
          className="px-4 pt-2 text-muted-foreground"
          testId="live-loading"
        />
      )}
      {tab === 'variables' && liveFailed && (
        <p role="alert" className="px-4 pt-2 text-sm text-destructive">
          {t('variables.liveFailed')}
        </p>
      )}
      {tab === 'variables' && live?.status === 'failed' && (
        <p role="alert" className="px-4 pt-2 text-sm text-destructive" data-testid="live-error">
          {live.message}
        </p>
      )}
      {tab === 'variables' && live?.status === 'no-ansible' && (
        <p role="alert" className="px-4 pt-2 text-sm text-destructive">
          {t('variables.noAnsible')}
        </p>
      )}
      {tab === 'variables' && live?.status === 'vault-locked' && (
        <div role="alert" className="flex items-center gap-3 px-4 pt-2 text-sm">
          <span>{t('inventory.vaultLocked')}</span>
          <Button
            size="sm"
            onClick={() => askVault(vaultIds?.find((id) => !id.unlocked)?.id ?? 'default')}
          >
            {t('editor.unlockButton')}
          </Button>
        </div>
      )}
      {tab === 'variables' && live?.status === 'ok' && (
        <p className="px-4 pt-2 text-xs text-muted-foreground" data-testid="live-note">
          {t('variables.liveNote', {
            time: new Date(live.loadedAt).toLocaleTimeString(),
          })}
        </p>
      )}
      {tab === 'graph' && resolution && host && (
        <Suspense fallback={<Busy label={t('variables.loading')} className="p-4" />}>
          <GraphPanel
            resolution={resolution}
            host={host}
            graph={graph}
            selected={selected}
            onClearSelection={() => select(undefined)}
            onOpenSource={(source) => {
              useNavigationStore.getState().setSection('editor')
              void useEditorStore.getState().openFile(source.path, { line: source.line })
            }}
            onOpenVariable={(name) => {
              select(name)
              setTab('variables')
            }}
          />
        </Suspense>
      )}
      {tab === 'facts' && <FactsPanel />}
      {tab === 'library' && <LibraryPanel />}
      {tab === 'cleanup' && <CleanupPanel />}
      {tab === 'compare' && <ComparePanel />}

      {loading && !resolution && (
        <Busy
          label={t('variables.loading')}
          className="p-4 text-muted-foreground"
          testId="variables-loading"
        />
      )}
      {failed && (
        <p role="alert" className="p-4 text-sm text-destructive">
          {t('variables.failed')}
        </p>
      )}
      {result?.status === 'no-inventory' && (
        <p className="p-4 text-sm text-muted-foreground">{t('inventory.none')}</p>
      )}
      {result?.status === 'vault-locked' && (
        <div
          role="alert"
          className="flex items-center gap-3 p-4 text-sm"
          data-testid="variables-vault-locked"
        >
          <span>{t('inventory.vaultLocked')}</span>
          <Button
            size="sm"
            onClick={() => askVault(vaultIds?.find((id) => !id.unlocked)?.id ?? 'default')}
          >
            {t('editor.unlockButton')}
          </Button>
        </div>
      )}
      {result?.status === 'failed' && (
        <p role="alert" className="p-4 text-sm text-destructive">
          {result.message}
        </p>
      )}

      {tab === 'variables' && resolution && (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(20rem,32rem)_1fr]">
          <div className="min-h-0 overflow-auto border-r" data-testid="variables-list">
            <p
              className="border-b px-3 py-1.5 text-xs text-muted-foreground"
              data-testid="variables-groups"
            >
              {t('variables.groups')}: {resolution.groups.join(' → ')}
            </p>
            {resolution.encryptedFiles.length > 0 && (
              <p
                className="border-b px-3 py-1.5 text-xs text-amber-600 dark:text-amber-400"
                data-testid="variables-encrypted-files"
              >
                {t('variables.encryptedFiles', { files: resolution.encryptedFiles.join(', ') })}
              </p>
            )}
            {shown.length === 0 && (
              <p className="p-3 text-sm text-muted-foreground">{t('variables.none')}</p>
            )}
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-3 py-1">{t('variables.name')}</th>
                  <th className="px-2 py-1">{t('variables.value')}</th>
                  <th className="px-2 py-1">{t('variables.source')}</th>
                  {liveVars && <th className="px-2 py-1">{t('variables.liveValue')}</th>}
                  <th className="px-2 py-1" title={t('variables.coveredHint')}>
                    {t('variables.coveredShort')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((variable) => (
                  <tr
                    key={variable.name}
                    onClick={() => select(variable.name)}
                    className={cn(
                      'cursor-pointer border-b hover:bg-accent/50',
                      selected === variable.name && 'bg-accent',
                    )}
                    data-testid={`variable-${variable.name}`}
                  >
                    <td className="px-3 py-1 font-mono text-xs">
                      {variable.name} <Uncertain variable={variable} />
                    </td>
                    <td
                      className="max-w-40 truncate px-2 py-1 font-mono text-xs"
                      data-testid="variable-value"
                    >
                      {valueText(variable.winner, t('variables.encrypted'))}
                    </td>
                    <td className="px-2 py-1 text-xs" data-testid="variable-source">
                      {variable.winner.path}:{variable.winner.line}
                    </td>
                    {liveVars && (
                      <td className="max-w-48 px-2 py-1" data-testid="variable-live">
                        {Object.hasOwn(liveVars, variable.name) && (
                          <LiveValue name={variable.name} value={liveVars[variable.name]} />
                        )}{' '}
                        <ComparisonBadge comparison={compareWith(variable, liveVars)!} />
                      </td>
                    )}
                    <td
                      className="px-2 py-1 text-xs text-muted-foreground"
                      data-testid="variable-covered"
                    >
                      {variable.overridden.length}
                    </td>
                  </tr>
                ))}
                {liveVars &&
                  liveOnly.map((name) => (
                    <tr key={`live:${name}`} className="border-b" data-testid={`live-only-${name}`}>
                      <td className="px-3 py-1 font-mono text-xs">{name}</td>
                      <td className="px-2 py-1 text-xs text-muted-foreground">—</td>
                      <td className="px-2 py-1 text-xs text-muted-foreground">—</td>
                      <td className="max-w-48 px-2 py-1" data-testid="variable-live">
                        <LiveValue name={name} value={liveVars[name]} />{' '}
                        <ComparisonBadge comparison="live-only" />
                      </td>
                      <td />
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <div className="min-h-0 overflow-auto">
            {current ? (
              <Detail variable={current} live={liveVars} />
            ) : (
              <p className="p-4 text-sm text-muted-foreground">{t('variables.pick')}</p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
