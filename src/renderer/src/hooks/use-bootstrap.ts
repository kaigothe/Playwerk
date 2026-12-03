import { useEffect } from 'react'
import i18n from '@renderer/i18n'
import { useProjectStore } from '@renderer/stores/project-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useThemeStore } from '@renderer/stores/theme-store'

/** Loads the saved settings and the open project once, when the window opens or reloads. */
export function useBootstrap(): void {
  const loadSettings = useSettingsStore((state) => state.load)
  const loadProject = useProjectStore((state) => state.load)
  const setTheme = useThemeStore((state) => state.setTheme)

  useEffect(() => {
    void loadSettings().then((settings) => {
      if (!settings) return
      setTheme(settings.theme)
      if (settings.language !== i18n.language) void i18n.changeLanguage(settings.language)
    })
    void loadProject()
  }, [loadSettings, loadProject, setTheme])
}
