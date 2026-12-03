import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Moon, Sun } from 'lucide-react'
import lockupOnDark from '@assets/logo/playwerk-lockup-dark-bg.svg'
import lockupOnLight from '@assets/logo/playwerk-lockup-light-bg.svg'
import { Button } from '@renderer/components/ui/button'
import { useAppInfo } from '@renderer/hooks/use-app-info'
import { useThemeStore } from '@renderer/stores/theme-store'

export function App() {
  const { t } = useTranslation()
  const theme = useThemeStore((state) => state.theme)
  const toggleTheme = useThemeStore((state) => state.toggleTheme)
  const appInfo = useAppInfo()

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  const themeLabel = theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark')

  return (
    <div className="flex h-full flex-col">
      <header className="flex justify-end p-3">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={themeLabel}
          title={themeLabel}
        >
          {theme === 'dark' ? <Sun /> : <Moon />}
        </Button>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6">
        <img
          src={theme === 'dark' ? lockupOnDark : lockupOnLight}
          alt={t('app.name')}
          width={360}
          draggable={false}
        />
        <p className="font-display text-lg text-muted-foreground">{t('app.tagline')}</p>
      </main>

      <footer className="p-3 text-center text-xs text-muted-foreground" data-testid="about-line">
        {appInfo && (
          <>
            {t('about.version', { version: appInfo.version })} ·{' '}
            {t('about.versions', appInfo.versions)}
          </>
        )}
      </footer>
    </div>
  )
}
