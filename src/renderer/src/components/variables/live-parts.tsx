import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock, RefreshCw, Search } from 'lucide-react'
import { isHidden, isVaulted, liveText, REDACTED, type Comparison } from '@shared/live'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/utils'
import { useVariablesStore } from '@renderer/stores/variables-store'
import { useVaultStore } from '@renderer/stores/vault-store'

/** What Ansible reports for a variable. A value from a vault stays hidden until the user asks. */
export function LiveValue({ name, value }: { name: string; value: unknown }) {
  const { t } = useTranslation()
  const clear = useVariablesStore((state) => state.revealed[name])
  const askVault = useVaultStore((state) => state.ask)

  if (value === REDACTED) {
    // Ansible itself hides this one (a value from a vault file); there is nothing to show.
    return (
      <span
        className="inline-flex items-center gap-1 text-xs text-muted-foreground"
        title={t('variables.redactedHint')}
        data-testid="live-redacted"
      >
        <Lock className="size-3" aria-hidden />
        {t('variables.encrypted')}
      </span>
    )
  }
  if (!isVaulted(value) && !isHidden(value)) {
    return (
      <span className="font-mono text-xs break-all" data-testid="live-value">
        {liveText(value)}
      </span>
    )
  }
  return <MaskedValue name={name} value={value} clear={clear} askVault={askVault} />
}

/**
 * A secret shown as dots, like a password field: the value appears while the pointer rests on it
 * (or the field has the focus) and is covered again afterwards.
 */
function MaskedValue({
  name,
  value,
  clear,
  askVault,
}: {
  name: string
  value: unknown
  clear: string | undefined
  askVault: (id: string) => void
}) {
  const { t } = useTranslation()
  const [over, setOver] = useState(false)
  const shown = over && clear !== undefined

  const enter = () => {
    setOver(true)
    if (clear !== undefined) return
    const store = useVariablesStore.getState()
    if (isVaulted(value)) {
      void store.reveal(name, value.__ansible_vault).then((result) => {
        if (result === 'locked') askVault('default')
      })
    } else {
      void store.revealHidden(name)
    }
  }

  return (
    <span
      className="inline-flex cursor-default items-center gap-1.5 rounded outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
      tabIndex={0}
      role="group"
      aria-label={t('variables.secretHint')}
      title={t('variables.secretHint')}
      data-testid="live-vault"
      onMouseEnter={enter}
      onMouseLeave={() => setOver(false)}
      onFocus={enter}
      onBlur={() => setOver(false)}
    >
      {shown ? (
        <span className="font-mono text-xs break-all" data-testid="live-value">
          {clear}
        </span>
      ) : (
        <span
          className="font-mono text-xs tracking-widest text-muted-foreground"
          data-testid="live-dots"
        >
          ••••••••
        </span>
      )}
    </span>
  )
}

const BADGE: Record<Comparison, string> = {
  same: 'text-emerald-600 dark:text-emerald-400',
  different: 'text-amber-600 dark:text-amber-400',
  expression: 'text-muted-foreground',
  'live-only': 'text-sky-600 dark:text-sky-400',
  'static-only': 'text-muted-foreground',
}

export function ComparisonBadge({ comparison }: { comparison: Comparison }) {
  const { t } = useTranslation()
  return (
    <span
      className={cn('text-xs', BADGE[comparison])}
      title={t(`variables.compare.${comparison}Hint`)}
      data-testid="live-comparison"
      data-comparison={comparison}
    >
      {t(`variables.compare.${comparison}`)}
    </span>
  )
}

/** The facts of the host: a button to collect them, when they were collected, a search. */
export function FactsPanel() {
  const { t, i18n } = useTranslation()
  const { facts, factsLoading, factsFailed, factsSearch, host } = useVariablesStore()
  const { loadFacts, setFactsSearch } = useVariablesStore.getState()
  const askVault = useVaultStore((state) => state.ask)

  const rows = useMemo(() => {
    if (facts?.status !== 'ok') return []
    const term = factsSearch.trim().toLowerCase()
    return Object.entries(facts.facts)
      .filter(([name]) => term === '' || name.toLowerCase().includes(term))
      .sort(([a], [b]) => a.localeCompare(b))
  }, [facts, factsSearch])

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="facts-panel">
      <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2">
        <Button
          size="sm"
          onClick={() => void loadFacts(facts?.status === 'ok')}
          disabled={!host || factsLoading}
          data-testid="facts-load"
        >
          <RefreshCw className={factsLoading ? 'animate-spin' : undefined} aria-hidden />
          {facts?.status === 'ok' ? t('variables.factsRefresh') : t('variables.factsLoad')}
        </Button>
        {facts?.status === 'ok' && (
          <span className="text-xs text-muted-foreground" data-testid="facts-time">
            {t(facts.cached ? 'variables.factsCached' : 'variables.factsFresh', {
              time: new Date(facts.collectedAt).toLocaleString(i18n.language),
            })}
          </span>
        )}
        {facts?.status === 'ok' && (
          <label className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              type="search"
              value={factsSearch}
              onChange={(event) => setFactsSearch(event.target.value)}
              placeholder={t('variables.factsSearch')}
              aria-label={t('variables.factsSearch')}
              className="rounded-md border bg-background py-1 pr-2 pl-7 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
              data-testid="facts-search"
            />
          </label>
        )}
      </div>
      {factsLoading && (
        <Busy
          label={t('variables.factsLoading')}
          className="p-4 text-muted-foreground"
          testId="facts-loading"
        />
      )}
      {factsFailed && (
        <p role="alert" className="p-4 text-sm text-destructive">
          {t('variables.liveFailed')}
        </p>
      )}
      {!facts && !factsLoading && !factsFailed && (
        <p className="p-4 text-sm text-muted-foreground">{t('variables.factsHint')}</p>
      )}
      {facts?.status === 'vault-locked' && (
        <div role="alert" className="flex items-center gap-3 p-4 text-sm">
          <span>{t('inventory.vaultLocked')}</span>
          <Button size="sm" onClick={() => askVault('default')}>
            {t('editor.unlockButton')}
          </Button>
        </div>
      )}
      {(facts?.status === 'failed' || facts?.status === 'unreachable') && (
        <p role="alert" className="p-4 text-sm text-destructive" data-testid="facts-error">
          {facts.status === 'unreachable' ? `${t('variables.unreachable')} ` : ''}
          {facts.message}
        </p>
      )}
      {facts?.status === 'no-ansible' && (
        <p role="alert" className="p-4 text-sm text-destructive">
          {t('variables.noAnsible')}
        </p>
      )}
      {facts?.status === 'ok' && (
        <div className="min-h-0 flex-1 overflow-auto">
          {rows.length === 0 && (
            <p className="p-3 text-sm text-muted-foreground">{t('variables.none')}</p>
          )}
          <table className="w-full text-sm">
            <tbody>
              {rows.map(([name, value]) => (
                <tr key={name} className="border-b align-top" data-testid={`fact-${name}`}>
                  <td className="px-3 py-1 font-mono text-xs whitespace-nowrap">{name}</td>
                  <td className="px-2 py-1 font-mono text-xs break-all">
                    {typeof value === 'string' ? value : JSON.stringify(value)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
