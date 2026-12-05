import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock, Search, X } from 'lucide-react'
import type { HostResolution, ResolvedVariable } from '@shared/project-model/precedence'
import { Busy } from '@renderer/components/ui/spinner'
import { useVariablesStore } from '@renderer/stores/variables-store'
import { LiveValue } from './live-parts'

/** The variables that say how Playwerk and Ansible reach the host: shown first, as its properties. */
const CONNECTION = [
  'ansible_host',
  'ansible_port',
  'ansible_user',
  'ansible_connection',
  'ansible_become',
  'ansible_become_user',
  'ansible_python_interpreter',
]

/**
 * The value of a variable: what Ansible reports once that is loaded (a secret stays dots until the
 * pointer rests on it, and then shows its clear text when the vault is open), else what the
 * winning file says; an encrypted value is never shown from the file.
 */
function Value({
  variable,
  live,
}: {
  variable: ResolvedVariable
  live: Record<string, unknown> | undefined
}) {
  const { t } = useTranslation()
  if (live && Object.hasOwn(live, variable.name)) {
    return <LiveValue name={variable.name} value={live[variable.name]} />
  }
  if (variable.winner.certainty === 'encrypted') {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <Lock className="size-3" aria-hidden />
        {t('variables.encrypted')}
      </span>
    )
  }
  return <span className="font-mono text-xs break-all">{variable.winner.value}</span>
}

interface HostPanelProps {
  resolution: HostResolution
  onClose: () => void
}

/**
 * Right of the graph: the server that was clicked, with its groups, how it is reached and every
 * variable with its value. The values are Ansible's own once they are loaded (that starts with the
 * panel), so secrets from the vault show as dots and open on hover while the vault is unlocked.
 */
export function HostPanel({ resolution, onClose }: HostPanelProps) {
  const { t } = useTranslation()
  const live = useVariablesStore((state) => state.live)
  const liveLoading = useVariablesStore((state) => state.liveLoading)
  const liveFailed = useVariablesStore((state) => state.liveFailed)
  const [search, setSearch] = useState('')

  useEffect(() => {
    const store = useVariablesStore.getState()
    if (!store.live && !store.liveLoading && !store.liveFailed) void store.loadLive()
  }, [resolution.host])

  const liveVars = live?.status === 'ok' ? live.live.vars : undefined
  const properties = useMemo(
    () =>
      CONNECTION.flatMap((name) => {
        const variable = resolution.variables.find((v) => v.name === name)
        return variable ? [variable] : []
      }),
    [resolution],
  )
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    return resolution.variables.filter(
      (variable) => term === '' || variable.name.toLowerCase().includes(term),
    )
  }, [resolution, search])

  return (
    <aside
      className="flex min-h-0 w-96 shrink-0 flex-col border-l bg-card"
      aria-label={t('variables.graph.panel.title', { host: resolution.host })}
      data-testid="host-panel"
      data-host={resolution.host}
    >
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <h2
          className="min-w-0 flex-1 truncate font-display text-base"
          data-testid="host-panel-name"
        >
          {resolution.host}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-muted-foreground hover:bg-accent"
          aria-label={t('variables.graph.panel.close')}
          data-testid="host-panel-close"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <section className="border-b px-3 py-2 text-sm">
          <h3 className="mb-1 text-xs font-medium text-muted-foreground uppercase">
            {t('variables.graph.panel.properties')}
          </h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">{t('variables.graph.panel.groups')}</dt>
            <dd className="font-mono text-xs break-all" data-testid="host-panel-groups">
              {resolution.groups.join(', ')}
            </dd>
            {properties.map((variable) => (
              <div key={variable.name} className="contents" data-testid="host-panel-property">
                <dt className="font-mono text-xs text-muted-foreground">{variable.name}</dt>
                <dd>
                  <Value variable={variable} live={liveVars} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="px-3 py-2">
          <div className="mb-1 flex items-center gap-2">
            <h3 className="text-xs font-medium text-muted-foreground uppercase">
              {t('variables.graph.panel.variables', { count: resolution.variables.length })}
            </h3>
            {liveLoading && (
              <Busy label={t('variables.graph.panel.loadingLive')} testId="host-panel-loading" />
            )}
          </div>
          {liveFailed && (
            <p className="mb-1 text-xs text-amber-600 dark:text-amber-400" role="status">
              {t('variables.graph.panel.liveFailed')}
            </p>
          )}
          {live && live.status !== 'ok' && (
            <p className="mb-1 text-xs text-amber-600 dark:text-amber-400" role="status">
              {t('variables.graph.panel.liveUnavailable')}
            </p>
          )}
          <label className="relative mb-2 flex items-center">
            <Search
              className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground"
              aria-hidden
            />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('variables.graph.panel.search')}
              className="h-8 w-full rounded-md border bg-background pr-2 pl-7 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              data-testid="host-panel-search"
            />
          </label>
          <ul className="flex flex-col divide-y">
            {rows.map((variable) => (
              <li
                key={variable.name}
                className="flex flex-col gap-0.5 py-1.5"
                data-testid="host-panel-variable"
                data-name={variable.name}
              >
                <span className="font-mono text-xs font-medium break-all">{variable.name}</span>
                <Value variable={variable} live={liveVars} />
              </li>
            ))}
            {rows.length === 0 && (
              <li className="py-2 text-sm text-muted-foreground">{t('variables.none')}</li>
            )}
          </ul>
        </section>
      </div>
    </aside>
  )
}
