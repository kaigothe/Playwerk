import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, Database } from 'lucide-react'
import {
  compareSides,
  countRows,
  filterRows,
  sidesOfValues,
  sidesOfVariables,
  type CompareRow,
} from '@shared/compare'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/utils'
import { useCompareStore, type HostData } from '@renderer/stores/compare-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useVariablesStore } from '@renderer/stores/variables-store'

/** The rows of the three categories for two servers, from what has been read of each. */
function rowsOf(left: HostData | undefined, right: HostData | undefined): CompareRow[] {
  const rows: CompareRow[] = []
  if (left?.static?.status === 'ok' && right?.static?.status === 'ok') {
    rows.push(
      ...compareSides(
        'variables',
        sidesOfVariables(left.static.resolution.variables),
        sidesOfVariables(right.static.resolution.variables),
      ),
    )
  }
  if (left?.live?.status === 'ok' && right?.live?.status === 'ok') {
    rows.push(
      ...compareSides(
        'live',
        sidesOfValues(left.live.live.vars),
        sidesOfValues(right.live.live.vars),
      ),
    )
  }
  if (left?.facts?.status === 'ok' && right?.facts?.status === 'ok') {
    rows.push(
      ...compareSides('facts', sidesOfValues(left.facts.facts), sidesOfValues(right.facts.facts)),
    )
  }
  return rows
}

const statusClass: Record<CompareRow['status'], string> = {
  same: '',
  different: 'bg-warning-soft',
  'only-left': 'bg-accent/50',
  'only-right': 'bg-accent/50',
}

/** Two servers side by side: variables (as the files say, and as Ansible reports them) and facts. */
export function ComparePanel() {
  const { t } = useTranslation()
  const store = useCompareStore()
  const host = useVariablesStore((state) => state.host)
  const inventory = useInventoryStore((state) => state.result)
  const hosts = inventory?.status === 'ok' ? Object.keys(inventory.model.hosts).sort() : []

  // The left server is the one the variables view shows; the right one defaults to the next.
  useEffect(() => {
    if (!host) return
    if (store.left === host && store.right !== '' && hosts.includes(store.right)) return
    const right =
      hosts.includes(store.right) && store.right !== host
        ? store.right
        : (hosts.find((name) => name !== host) ?? '')
    void useCompareStore.getState().setHosts(host, right)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, hosts.join('\n')])

  const left = store.data[store.left]
  const right = store.data[store.right]
  const rows = useMemo(() => rowsOf(left, right), [left, right])
  const shown = useMemo(
    () =>
      filterRows(rows, {
        onlyDifferences: store.onlyDifferences,
        category: store.category,
        search: store.search,
      }),
    [rows, store.onlyDifferences, store.category, store.search],
  )
  const counts = countRows(rows)
  const busy = Object.values(store.loading).some(Boolean)
  const problem = [left?.static, right?.static].find((result) => result && result.status !== 'ok')

  if (!host) {
    return <p className="p-4 text-sm text-muted-foreground">{t('compare.pickHost')}</p>
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="compare-panel">
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm">
        <span className="font-mono font-semibold" data-testid="compare-left">
          {store.left}
        </span>
        <span className="text-muted-foreground">{t('compare.with')}</span>
        <select
          value={store.right}
          onChange={(event) => void store.setHosts(store.left, event.target.value)}
          aria-label={t('compare.other')}
          className="h-8 rounded-md border bg-background px-2 font-mono"
          data-testid="compare-right"
        >
          {hosts
            .filter((name) => name !== store.left)
            .map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
        </select>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={store.onlyDifferences}
            onChange={(event) => store.setOnlyDifferences(event.target.checked)}
            data-testid="compare-only-differences"
          />
          {t('compare.onlyDifferences')}
        </label>
        <select
          value={store.category}
          onChange={(event) => store.setCategory(event.target.value as typeof store.category)}
          aria-label={t('compare.category')}
          className="h-8 rounded-md border bg-background px-2"
          data-testid="compare-category"
        >
          <option value="">{t('compare.all')}</option>
          <option value="variables">{t('compare.cat.variables')}</option>
          <option value="live">{t('compare.cat.live')}</option>
          <option value="facts">{t('compare.cat.facts')}</option>
        </select>
        <input
          value={store.search}
          onChange={(event) => store.setSearch(event.target.value)}
          placeholder={t('compare.search')}
          aria-label={t('compare.search')}
          className="h-8 w-40 rounded-md border bg-background px-2"
          data-testid="compare-search"
        />
        <Button
          size="sm"
          variant="outline"
          onClick={() => void store.loadLive()}
          disabled={busy || !store.right}
          data-testid="compare-load-live"
        >
          <Activity className="size-4" aria-hidden />
          {t('compare.loadLive')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void store.loadFacts()}
          disabled={busy || !store.right}
          data-testid="compare-load-facts"
        >
          <Database className="size-4" aria-hidden />
          {t('compare.loadFacts')}
        </Button>
      </div>

      {busy && <Busy label={t('compare.loading')} className="px-4 py-2" />}
      {problem && problem.status !== 'ok' && (
        <p
          className="px-4 py-2 text-sm text-destructive"
          role="alert"
          data-testid="compare-problem"
        >
          {t(`compare.problem.${problem.status}`)}
        </p>
      )}
      {rows.length > 0 && (
        <p
          className="border-b px-4 py-1.5 text-xs text-muted-foreground"
          data-testid="compare-summary"
        >
          {t('compare.summary', {
            different: counts.different,
            onlyLeft: counts['only-left'],
            onlyRight: counts['only-right'],
            same: counts.same,
          })}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {rows.length > 0 && shown.length === 0 && (
          <p className="p-4 text-sm text-muted-foreground" data-testid="compare-none">
            {t('compare.noDifferences')}
          </p>
        )}
        {shown.length > 0 && (
          <table className="w-full table-fixed text-left text-sm" data-testid="compare-table">
            <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
              <tr>
                <th className="w-1/4 px-3 py-1.5 font-medium">{t('compare.name')}</th>
                <th className="w-[37%] px-3 py-1.5 font-mono font-medium">{store.left}</th>
                <th className="w-[37%] px-3 py-1.5 font-mono font-medium">{store.right}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr
                  key={`${row.category}:${row.key}`}
                  className={cn('border-t align-top', statusClass[row.status])}
                  data-testid={`compare-row-${row.category}-${row.key}`}
                  data-status={row.status}
                >
                  <td className="px-3 py-1.5 font-mono text-[13px] break-all">
                    {row.key}
                    <span className="block text-[11px] text-muted-foreground">
                      {t(`compare.cat.${row.category}`)}
                    </span>
                  </td>
                  {(['left', 'right'] as const).map((side) => {
                    const value = row[side]
                    const origin = side === 'left' ? row.leftOrigin : row.rightOrigin
                    return (
                      <td key={side} className="px-3 py-1.5 font-mono text-[13px] break-all">
                        {value === undefined ? (
                          <span className="text-muted-foreground">{t('compare.missing')}</span>
                        ) : (
                          value
                        )}
                        {origin && (
                          <span className="block font-sans text-[11px] text-muted-foreground">
                            {origin}
                          </span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
