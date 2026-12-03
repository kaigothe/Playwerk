import { useTranslation } from 'react-i18next'
import type { Section } from '@renderer/stores/navigation-store'

/** Areas that arrive with later tasks of v0.1 show what they will be. */
export function PlaceholderView({
  section,
}: {
  section: Exclude<Section, 'project' | 'editor' | 'inventory' | 'settings'>
}) {
  const { t } = useTranslation()
  return (
    <section className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
      <h1 className="font-display text-xl">{t(`nav.${section}`)}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{t(`placeholder.${section}`)}</p>
    </section>
  )
}
