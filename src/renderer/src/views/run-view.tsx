import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckPanel } from '@renderer/components/run/check-panel'
import { DriftPanel } from '@renderer/components/run/drift-panel'
import { HistoryPanel } from '@renderer/components/run/history-panel'
import { RunPanel } from '@renderer/components/run/run-panel'
import { cn } from '@renderer/lib/utils'
import { useRunStore } from '@renderer/stores/run-store'
import { useSecretsStore } from '@renderer/stores/secrets-store'
import { useCheckStore } from '@renderer/stores/check-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'

/** The Run area: checks of the project now; trial runs and runs follow with the next task. */
export function RunView() {
  const { t } = useTranslation()
  const path = useProjectStore((state) => state.project?.path)
  const begin = useCheckStore((state) => state.begin)
  const beginRun = useRunStore((state) => state.begin)
  const beginSecrets = useSecretsStore((state) => state.begin)
  const running = useRunStore((state) => state.run?.phase === 'running')
  const tab = useNavigationStore((state) => state.runTab)
  const setTab = useNavigationStore((state) => state.setRunTab)

  useEffect(() => {
    if (path) {
      begin(path)
      beginRun(path)
      beginSecrets(path)
    }
  }, [path, begin, beginRun, beginSecrets])

  if (!path) {
    return (
      <section className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
        {t('check.noProject')}
      </section>
    )
  }
  return (
    <section className="flex h-full min-w-0 flex-col" aria-label={t('nav.run')}>
      <div className="flex items-center gap-4 border-b px-3 py-2">
        <h1 className="font-display text-lg">{t('nav.run')}</h1>
        <div role="tablist" aria-label={t('nav.run')} className="flex gap-1">
          {(['run', 'check', 'history', 'drift'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              data-testid={`run-tab-${id}`}
              className={cn(
                'rounded-md px-3 py-1 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60',
                tab === id
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:bg-accent/50',
              )}
            >
              {t(`run.tab.${id}`)}
              {id === 'run' && running && (
                <span className="ml-1 text-primary" aria-hidden>
                  ●
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      {tab === 'run' ? (
        <RunPanel />
      ) : tab === 'check' ? (
        <CheckPanel />
      ) : tab === 'drift' ? (
        <DriftPanel />
      ) : (
        <HistoryPanel />
      )}
    </section>
  )
}
