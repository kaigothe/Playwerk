import { useTranslation } from 'react-i18next'
import i18n from '@renderer/i18n'
import { settingCategories, settingDefs } from '@shared/settings/registry'
import { customComponents } from '@renderer/settings/components'
import { SettingsPage } from '@renderer/settings/settings-page'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useThemeStore } from '@renderer/stores/theme-store'

/** What a change does besides saving it (the app follows the theme and the language at once). */
const effects: Record<string, (value: unknown) => void> = {
  theme: (value) => useThemeStore.getState().setTheme(value as 'dark' | 'light'),
  language: (value) => void i18n.changeLanguage(value as string),
}

export function SettingsView() {
  const { t } = useTranslation()
  const settings = useSettingsStore((state) => state.settings)
  const theme = useThemeStore((state) => state.theme)
  const update = useSettingsStore((state) => state.update)

  const values: Record<string, unknown> = { ...settings, theme: settings?.theme ?? theme }

  const change = (key: string, value: unknown) => {
    effects[key]?.(value)
    void update({ [key]: value })
  }

  return (
    <section
      className="mx-auto flex h-full w-full max-w-5xl flex-col gap-4 p-8"
      data-testid="settings-view"
    >
      <h1 className="font-display text-2xl">{t('nav.settings')}</h1>
      <SettingsPage
        defs={settingDefs}
        categories={settingCategories}
        values={values}
        onChange={change}
        components={customComponents}
      />
    </section>
  )
}
