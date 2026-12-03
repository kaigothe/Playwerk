import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleHelp, Lock, RefreshCw, Search } from 'lucide-react'
import { titleOf } from '@shared/project-model/precedence-table'
import type { ResolvedVariable } from '@shared/project-model/precedence'
import type { VarDefinition } from '@shared/project-model/types'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/utils'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { resolutionOf, useVariablesStore } from '@renderer/stores/variables-store'
import { useVaultStore } from '@renderer/stores/vault-store'

function valueText(definition: VarDefinition, encrypted: string): string {
  return definition.certainty === 'encrypted' ? encrypted : definition.value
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

function Detail({ variable }: { variable: ResolvedVariable }) {
  const { t } = useTranslation()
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
  const project = useProjectStore((state) => state.project)
  const path = project?.path
  const { host, result, loading, failed, search, onlyOverridden, onlyUncertain, selected } =
    useVariablesStore()
  const { begin, choose, reload, select, setSearch, setOnlyOverridden, setOnlyUncertain } =
    useVariablesStore.getState()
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
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={() => void reload()}
          disabled={!host || loading}
          data-testid="variables-reload"
        >
          <RefreshCw className={loading ? 'animate-spin' : undefined} aria-hidden />
          {t('inventory.reload')}
        </Button>
      </div>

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

      {resolution && (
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
                    <td
                      className="px-2 py-1 text-xs text-muted-foreground"
                      data-testid="variable-covered"
                    >
                      {variable.overridden.length}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="min-h-0 overflow-auto">
            {current ? (
              <Detail variable={current} />
            ) : (
              <p className="p-4 text-sm text-muted-foreground">{t('variables.pick')}</p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
