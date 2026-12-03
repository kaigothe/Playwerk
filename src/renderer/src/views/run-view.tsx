import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckPanel } from '@renderer/components/run/check-panel'
import { useCheckStore } from '@renderer/stores/check-store'
import { useProjectStore } from '@renderer/stores/project-store'

/** The Run area: checks of the project now; trial runs and runs follow with the next task. */
export function RunView() {
  const { t } = useTranslation()
  const path = useProjectStore((state) => state.project?.path)
  const begin = useCheckStore((state) => state.begin)

  useEffect(() => {
    if (path) begin(path)
  }, [path, begin])

  if (!path) {
    return (
      <section className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
        {t('check.noProject')}
      </section>
    )
  }
  return (
    <section className="flex h-full min-w-0 flex-col" aria-label={t('nav.run')}>
      <div className="border-b px-3 py-2">
        <h1 className="font-display text-lg">{t('nav.run')}</h1>
      </div>
      <CheckPanel />
    </section>
  )
}
