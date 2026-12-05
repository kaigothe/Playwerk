import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { environmentStyle } from '@shared/environments'
import type { InventoryModel } from '@shared/inventory'
import { cn } from '@renderer/lib/utils'
import { useHostEnvironments } from '@renderer/hooks/use-environments'
import { useInventoryStore } from '@renderer/stores/inventory-store'

/** The state of a server in the list: the last connection test, or nothing yet. */
function StatusDot({ host }: { host: string }) {
  const { t } = useTranslation()
  const result = useInventoryStore((state) => state.tests[host])
  const label = !result
    ? t('inventory.list.untested')
    : result.outcome === 'reachable'
      ? t('inventory.test.reachable')
      : t('inventory.test.failedShort')
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid={`list-dot-${host}`}
      data-outcome={result?.outcome ?? 'untested'}
      className={cn(
        'inline-block size-2 rounded-full',
        !result && 'border border-muted-foreground',
        result?.outcome === 'reachable' && 'bg-success',
        result && result.outcome !== 'reachable' && 'bg-destructive',
      )}
    />
  )
}

/**
 * The servers as one table, as in the mockup: state, name, address and groups, with the
 * environment first among the groups. Hosts are chosen here like in the tree; the detail
 * beside it is the same.
 */
export function HostTable({ model }: { model: InventoryModel }) {
  const { t } = useTranslation()
  const search = useInventoryStore((state) => state.search)
    .trim()
    .toLowerCase()
  const selection = useInventoryStore((state) => state.selection)
  const select = useInventoryStore((state) => state.select)
  const environments = useHostEnvironments()

  const hosts = useMemo(
    () =>
      Object.values(model.hosts).filter(
        (host) =>
          search === '' ||
          host.name.toLowerCase().includes(search) ||
          host.groups.some((group) => group.toLowerCase().includes(search)) ||
          String(host.vars['ansible_host'] ?? '')
            .toLowerCase()
            .includes(search),
      ),
    [model, search],
  )

  if (Object.keys(model.hosts).length === 0) {
    return <p className="p-3 text-sm text-muted-foreground">{t('inventory.empty')}</p>
  }
  if (hosts.length === 0) {
    return (
      <p className="p-3 text-sm text-muted-foreground" data-testid="inventory-no-match">
        {t('inventory.noMatch')}
      </p>
    )
  }

  return (
    <table className="w-full border-collapse text-[13px]" data-testid="inventory-table">
      <thead>
        <tr className="text-left text-xs text-muted-foreground">
          <th className="w-6 border-b py-2 pl-3" aria-label={t('inventory.list.state')} />
          <th className="border-b px-1.5 py-2 font-semibold">{t('inventory.list.server')}</th>
          <th className="border-b px-1.5 py-2 font-semibold">{t('inventory.list.address')}</th>
          <th className="border-b px-1.5 py-2 font-semibold">{t('inventory.list.groups')}</th>
        </tr>
      </thead>
      <tbody>
        {hosts.map((host) => {
          const selected = selection?.kind === 'host' && selection.name === host.name
          const environment = environments[host.name]?.environment
          const address = host.vars['ansible_host']
          return (
            <tr
              key={host.name}
              aria-selected={selected}
              onClick={() => select({ kind: 'host', name: host.name })}
              className={cn(
                'cursor-pointer border-b border-border/60 hover:bg-accent/40',
                selected && 'bg-accent',
              )}
              data-testid={`host-row-${host.name}`}
            >
              <td className="py-2.5 pl-3">
                <StatusDot host={host.name} />
              </td>
              <td className="px-1.5 py-2.5 font-semibold">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    select({ kind: 'host', name: host.name })
                  }}
                  className="outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
                >
                  {host.name}
                </button>
              </td>
              <td className="px-1.5 py-2.5 font-mono text-xs text-muted-foreground">
                {typeof address === 'string' ? address : '–'}
              </td>
              <td className="px-1.5 py-2">
                <span className="flex flex-wrap gap-1">
                  {environment && (
                    <span
                      className={cn(
                        'rounded bg-secondary px-1.5 py-px text-xs font-medium',
                        environmentStyle[environment.color].text,
                      )}
                      data-testid={`list-env-${host.name}`}
                    >
                      {environment.name}
                    </span>
                  )}
                  {host.groups.map((group) => (
                    <span key={group} className="rounded bg-accent px-1.5 py-px text-xs">
                      {group}
                    </span>
                  ))}
                  {!environment && host.groups.length === 0 && (
                    <span className="text-muted-foreground">{t('inventory.list.noGroup')}</span>
                  )}
                </span>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
