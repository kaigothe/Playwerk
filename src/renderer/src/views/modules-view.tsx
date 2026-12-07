import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw, Search } from 'lucide-react'
import { PLUGIN_TYPES } from '@shared/modules'
import { ModuleDetail } from '@renderer/components/modules/module-detail'
import { Button } from '@renderer/components/ui/button'
import { errorMessageKey } from '@renderer/lib/ipc'
import { cn } from '@renderer/lib/utils'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { ModelProgress } from '@renderer/components/ai/model-status'
import { useAiStore } from '@renderer/stores/ai-store'
import { useModulesStore } from '@renderer/stores/modules-store'

/** Follows the state of the index while the area is open; the first message asks the main process to start reading. */
function useIndexStatus(): void {
  useEffect(() => {
    const cancel = window.playwerk.modules.status(
      {},
      {
        onData: (status) => useModulesStore.getState().onStatus(status),
        onError: (error) => console.error('The module index stream stopped', error),
      },
    )
    const cancelAi = window.playwerk.modules.ai(
      {},
      {
        onData: (ai) => useModulesStore.getState().onAi(ai),
        onError: (error) => console.error('The AI search stream stopped', error),
      },
    )
    void useModulesStore.getState().search()
    return () => {
      cancel()
      cancelAi()
    }
  }, [])
}

/** Says what the search by meaning is doing, when it does something. */
function AiLine() {
  const { t } = useTranslation()
  const ai = useModulesStore((state) => state.ai)
  const enabled = useSettingsStore((state) => state.settings?.aiSearch !== false)
  if (!enabled || ai.state === 'off') return null
  const text =
    ai.state === 'indexing'
      ? ai.total > 0
        ? t('modules.ai.indexing', { percent: Math.floor((ai.done / ai.total) * 100) })
        : t('modules.ai.waiting')
      : ai.state === 'warming'
        ? t('modules.ai.warming')
        : t('modules.ai.ready')
  return (
    <p className="text-xs text-muted-foreground" data-testid="modules-ai" data-state={ai.state}>
      {text}
    </p>
  )
}

function IndexStatusLine() {
  const { t } = useTranslation()
  const status = useModulesStore((state) => state.status)
  const rebuild = useModulesStore((state) => state.rebuild)
  let text: string
  switch (status.state) {
    case 'idle':
      text = t('modules.status.idle')
      break
    case 'no-ansible':
      text = t('modules.noAnsible')
      break
    case 'failed':
      text = t('modules.status.failed')
      break
    case 'building':
      text =
        status.phase === 'list'
          ? t('modules.status.list')
          : t('modules.status.details', { done: status.done, total: status.total })
      break
    case 'ready':
      text = t(status.fromCache ? 'modules.status.readyCache' : 'modules.status.ready', {
        count: status.count,
      })
      if (status.problems > 0)
        text += ` ${t('modules.status.problems', { count: status.problems })}`
      break
  }
  return (
    <div
      className="flex items-center gap-2 text-xs text-muted-foreground"
      data-testid="modules-status"
    >
      <span className="min-w-0 flex-1 truncate" title={text}>
        {text}
      </span>
      {status.state === 'building' && status.phase === 'details' && status.total > 0 && (
        <progress className="h-1.5 w-20" value={status.done} max={status.total} aria-label={text} />
      )}
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        onClick={() => void rebuild()}
        disabled={status.state === 'building'}
        aria-label={t('modules.rebuild')}
        title={t('modules.rebuild')}
        data-testid="modules-rebuild"
      >
        <RefreshCw className="size-3.5" />
      </Button>
    </div>
  )
}

/** The module explorer: search every module and plugin `ansible-doc` knows, read its documentation, put an example into the editor. */
export function ModulesView() {
  const { t } = useTranslation()
  useIndexStatus()
  const query = useModulesStore((state) => state.query)
  const collection = useModulesStore((state) => state.collection)
  const type = useModulesStore((state) => state.type)
  const reply = useModulesStore((state) => state.reply)
  const error = useModulesStore((state) => state.error)
  const selected = useModulesStore((state) => state.selected)
  const aiHits = useModulesStore((state) => state.aiHits)
  const aiSearch = useSettingsStore((state) => state.settings?.aiSearch !== false)
  const aiState = useAiStore((state) => state.model?.state)

  // The first opening of the explorer starts the download of the AI model, once, if the search is on.
  useEffect(() => {
    void useAiStore.getState().ensure()
  }, [])

  // Search while typing, after a short pause.
  useEffect(() => {
    const timer = setTimeout(() => void useModulesStore.getState().search(), 120)
    return () => clearTimeout(timer)
  }, [query, collection, type])

  return (
    <section
      className="flex h-full min-h-0"
      aria-label={t('nav.modules')}
      data-testid="modules-view"
    >
      <div className="flex w-[380px] shrink-0 flex-col gap-2 border-r p-3">
        <label className="relative block">
          <span className="sr-only">{t('modules.search')}</span>
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            autoFocus
            value={query}
            onChange={(event) => useModulesStore.getState().setQuery(event.target.value)}
            placeholder={t('modules.searchPlaceholder')}
            spellCheck={false}
            className="h-9 w-full rounded-md border bg-background pr-3 pl-8 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            data-testid="modules-search"
          />
        </label>
        <div className="flex gap-2">
          <select
            value={collection}
            onChange={(event) => useModulesStore.getState().setCollection(event.target.value)}
            aria-label={t('modules.collection')}
            className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
            data-testid="modules-collection"
          >
            <option value="">{t('modules.allCollections')}</option>
            {reply?.collections.map((entry) => (
              <option key={entry.name} value={entry.name}>
                {entry.name} ({entry.count})
              </option>
            ))}
          </select>
          <select
            value={type}
            onChange={(event) =>
              useModulesStore.getState().setType(event.target.value as typeof type)
            }
            aria-label={t('modules.kind')}
            className="h-8 rounded-md border bg-background px-2 text-sm"
            data-testid="modules-type"
          >
            <option value="">{t('modules.allTypes')}</option>
            {PLUGIN_TYPES.map((kind) => (
              <option key={kind} value={kind}>
                {t(`modules.type.${kind}`)}
              </option>
            ))}
          </select>
        </div>
        <IndexStatusLine />
        <AiLine />
        {aiSearch && aiState !== undefined && aiState !== 'ready' && (
          <div className="rounded-md border border-dashed p-2" data-testid="ai-banner">
            <ModelProgress />
          </div>
        )}
        {error && (
          <p className="text-xs text-destructive" role="alert">
            {t(errorMessageKey(error))}
          </p>
        )}
        {reply && (
          <p className="text-xs text-muted-foreground" data-testid="modules-count">
            {reply.total > reply.hits.length
              ? t('modules.countMore', { shown: reply.hits.length, total: reply.total })
              : t('modules.count', { count: reply.total })}
          </p>
        )}
        <ul className="min-h-0 flex-1 overflow-auto" data-testid="modules-hits">
          {reply?.hits.map((hit) => {
            const short = hit.name.split('.').pop() ?? hit.name
            const prefix = hit.name.slice(0, hit.name.length - short.length)
            const active = selected?.name === hit.name && selected.type === hit.type
            return (
              <li key={`${hit.type}:${hit.name}`}>
                <button
                  type="button"
                  onClick={() => void useModulesStore.getState().select(hit)}
                  aria-current={active ? 'true' : undefined}
                  data-testid={`module-hit-${hit.name}`}
                  className={cn(
                    'flex w-full flex-col gap-0.5 border-l-2 px-2.5 py-1.5 text-left outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60',
                    active ? 'pw-active-row' : 'border-transparent hover:bg-accent/40',
                  )}
                >
                  <span className="truncate font-mono text-[13px]">
                    <span className="text-muted-foreground">{prefix}</span>
                    <span className="font-semibold">{short}</span>
                    {aiHits.has(`${hit.type}:${hit.name}`) && (
                      <span
                        className="pw-badge ml-1.5 bg-primary/15 text-primary"
                        title={t('modules.ai.byMeaning')}
                        data-testid={`module-ai-${hit.name}`}
                      >
                        {t('modules.ai.tag')}
                      </span>
                    )}
                    {hit.type !== 'module' && (
                      <span className="pw-badge ml-1.5 bg-accent text-accent-foreground">
                        {t(`modules.type.${hit.type}`)}
                      </span>
                    )}
                  </span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">
                    {hit.shortDescription}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      <div className="min-w-0 flex-1 overflow-auto">
        <ModuleDetail />
      </div>
    </section>
  )
}
