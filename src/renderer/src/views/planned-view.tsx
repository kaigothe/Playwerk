import { useTranslation } from 'react-i18next'
import { Hammer } from 'lucide-react'
import type { PlannedSection } from '@renderer/stores/navigation-store'

/** An area that is in the mockups but not built yet: says so, and where it is planned. */
export function PlannedView({ section }: { section: PlannedSection }) {
  const { t } = useTranslation()
  return (
    <section
      className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
      aria-label={t(`nav.${section}`)}
      data-testid={`planned-${section}`}
    >
      <Hammer className="size-8 text-muted-foreground" aria-hidden />
      <h1 className="font-display text-2xl">{t(`nav.${section}`)}</h1>
      <span className="pw-badge-warning">{t('planned.badge')}</span>
      <p className="max-w-md text-sm text-muted-foreground">{t(`planned.${section}.text`)}</p>
      <p className="text-xs text-muted-foreground">{t(`planned.${section}.plan`)}</p>
    </section>
  )
}
