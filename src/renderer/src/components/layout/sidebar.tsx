import { useTranslation } from 'react-i18next'
import { FileCode2, FolderOpen, Moon, Play, Server, Settings, Sun, Variable } from 'lucide-react'
import markOnDark from '@assets/logo/playwerk-mark-dark-bg.svg'
import markOnLight from '@assets/logo/playwerk-mark-light-bg.svg'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { useNavigationStore, type Section } from '@renderer/stores/navigation-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useThemeStore } from '@renderer/stores/theme-store'

const icons: Record<Section, typeof FolderOpen> = {
  project: FolderOpen,
  editor: FileCode2,
  inventory: Server,
  variables: Variable,
  run: Play,
  settings: Settings,
}

const mainSections: Section[] = ['project', 'editor', 'inventory', 'variables', 'run']

function NavButton({ section }: { section: Section }) {
  const { t } = useTranslation()
  const active = useNavigationStore((state) => state.section === section)
  const setSection = useNavigationStore((state) => state.setSection)
  const Icon = icons[section]

  return (
    <button
      type="button"
      onClick={() => setSection(section)}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        active ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/50',
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {t(`nav.${section}`)}
    </button>
  )
}

/** Navigation between the v0.1 areas, and the light/dark switch. */
export function Sidebar() {
  const { t } = useTranslation()
  const theme = useThemeStore((state) => state.theme)
  const setTheme = useThemeStore((state) => state.setTheme)
  const updateSettings = useSettingsStore((state) => state.update)

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    void updateSettings({ theme: next })
  }
  const themeLabel = theme === 'dark' ? t('theme.switchToLight') : t('theme.switchToDark')

  return (
    <nav
      aria-label={t('nav.label')}
      className="flex w-56 shrink-0 flex-col gap-1 border-r p-3"
      data-testid="sidebar"
    >
      <div className="mb-3 flex items-center gap-2 px-2 py-1">
        <img
          src={theme === 'dark' ? markOnDark : markOnLight}
          alt=""
          width={24}
          height={24}
          draggable={false}
        />
        <span className="font-display text-base">{t('app.name')}</span>
      </div>

      {mainSections.map((section) => (
        <NavButton key={section} section={section} />
      ))}

      <div className="mt-auto flex flex-col gap-1">
        <NavButton section="settings" />
        <Button
          variant="ghost"
          size="sm"
          className="justify-start gap-3 px-3 text-muted-foreground"
          onClick={toggleTheme}
          aria-label={themeLabel}
          title={themeLabel}
        >
          {theme === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}
          {theme === 'dark' ? t('theme.light') : t('theme.dark')}
        </Button>
      </div>
    </nav>
  )
}
