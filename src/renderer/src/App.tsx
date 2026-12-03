import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Moon, Sun } from 'lucide-react'
import lockupOnDark from '@assets/logo/playwerk-lockup-dark-bg.svg'
import lockupOnLight from '@assets/logo/playwerk-lockup-light-bg.svg'
import { EnvironmentView } from '@renderer/components/environment-view'
import { InstallDialog } from '@renderer/components/install-dialog'
import { Button } from '@renderer/components/ui/button'
import { useAppInfo } from '@renderer/hooks/use-app-info'
import { needsInstall } from '@shared/bridge/environment'
import { useEnvironment } from '@renderer/hooks/use-environment'
import { useThemeStore } from '@renderer/stores/theme-store'

export function App() {
  const { t } = useTranslation()
  const theme = useThemeStore((state) => state.theme)
  const toggleTheme = useThemeStore((state) => state.toggleTheme)
  const appInfo = useAppInfo()
  const environment = useEnvironment()
  const [requested, setRequested] = useState<'install' | 'repair'>()
  const [promptDismissed, setPromptDismissed] = useState(false)

  // The dialog opens by itself when required tools are missing or broken, until the user closes
  // it once. Missing tools are installed; tools that are there but broken are repaired.
  const report = environment.state.status === 'ready' ? environment.state.report : undefined
  const toolsNeedHelp = report !== undefined && !report.ready
  const autoMode = report && needsInstall(report) ? 'install' : 'repair'
  const dialogMode = requested ?? autoMode
  const installOpen =
    requested !== undefined ||
    (toolsNeedHelp && !promptDismissed && appInfo?.promptToInstall === true)

  const onInstallOpenChange = (open: boolean) => {
    if (!open) setRequested(undefined)
    if (!open) {
      setPromptDismissed(true)
      // Whatever happened in the dialog, look again.
      environment.recheck()
    }
  }

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  const themeLabel = theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark')

  return (
    <>
      {/* `inert` keeps focus and clicks out of the page while the dialog is open. */}
      <div className="flex h-full flex-col" inert={installOpen}>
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
          {/* Moves into the settings once the app shell exists (M1-05). */}
          <EnvironmentView
            state={environment.state}
            recheck={environment.recheck}
            onInstall={() => setRequested('install')}
            onRepair={() => setRequested('repair')}
          />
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
      <InstallDialog open={installOpen} mode={dialogMode} onOpenChange={onInstallOpenChange} />
    </>
  )
}
