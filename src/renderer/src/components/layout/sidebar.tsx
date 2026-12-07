import { useTranslation } from 'react-i18next'
import {
  Blocks,
  FileCode2,
  FolderOpen,
  GitBranch,
  Lock,
  Moon,
  Package,
  Play,
  Server,
  Settings,
  SquareTerminal,
  Sun,
  Variable,
} from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { isPlanned, useNavigationStore, type Section } from '@renderer/stores/navigation-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { useThemeStore } from '@renderer/stores/theme-store'

const icons: Record<Section, typeof FolderOpen> = {
  project: FolderOpen,
  editor: FileCode2,
  git: GitBranch,
  inventory: Server,
  variables: Variable,
  modules: Package,
  builder: Blocks,
  run: Play,
  terminal: SquareTerminal,
  vault: Lock,
  settings: Settings,
}

/** The order of the mockups (Editor, Inventar, Variablen, Module, Baukasten, Run, Vault). */
const mainSections: Section[] = [
  'project',
  'editor',
  'git',
  'inventory',
  'variables',
  'modules',
  'builder',
  'run',
  'terminal',
  'vault',
]

const button =
  'relative flex size-10 items-center justify-center rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'

function NavButton({ section }: { section: Section }) {
  const { t } = useTranslation()
  const active = useNavigationStore((state) => state.section === section)
  const setSection = useNavigationStore((state) => state.setSection)
  const Icon = icons[section]
  const planned = isPlanned(section)
  const label = t(`nav.${section}`)

  return (
    <button
      type="button"
      onClick={() => setSection(section)}
      aria-current={active ? 'page' : undefined}
      aria-label={label}
      title={planned ? `${label} · ${t('planned.badge')}` : label}
      data-testid={`nav-${section}`}
      data-planned={planned || undefined}
      className={cn(
        button,
        active ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/50',
        planned && !active && 'opacity-60',
      )}
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      {planned && (
        <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-warning" aria-hidden />
      )}
    </button>
  )
}

/** Icon rail between the areas of the app, with settings and the light/dark switch at the bottom. */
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
      className="flex w-[52px] shrink-0 flex-col items-center gap-1.5 border-r bg-rail pt-2.5 pb-2.5"
      data-testid="sidebar"
    >
      {mainSections.map((section) => (
        <NavButton key={section} section={section} />
      ))}

      <div className="mt-auto flex flex-col items-center gap-1.5">
        <NavButton section="settings" />
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={themeLabel}
          title={themeLabel}
          className={cn(button, 'text-muted-foreground hover:bg-accent/50')}
        >
          {theme === 'dark' ? (
            <Sun className="size-5" aria-hidden />
          ) : (
            <Moon className="size-5" aria-hidden />
          )}
        </button>
      </div>
    </nav>
  )
}
