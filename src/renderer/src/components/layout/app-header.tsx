import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Play } from 'lucide-react'
import markOnDark from '@assets/logo/playwerk-mark-dark-bg.svg'
import markOnLight from '@assets/logo/playwerk-mark-light-bg.svg'
import { useInventoryModel } from '@renderer/hooks/use-environments'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useRunStore } from '@renderer/stores/run-store'
import { useThemeStore } from '@renderer/stores/theme-store'

/** Loads the inventory once a project is open, so that the header can offer its servers. */
function useInventoryForHeader(path: string | undefined): void {
  useEffect(() => {
    if (!path) return
    const store = useInventoryStore.getState()
    store.begin(path)
    if (!store.result && !store.loading) void store.init()
  }, [path])
}

/** While a run is in progress: its mode and how long it has been going, in the warning colour. */
function RunningIndicator() {
  const { t } = useTranslation()
  const startedAt = useRunStore((state) =>
    state.run?.phase === 'running' ? state.run.startedAt : undefined,
  )
  const mode = useRunStore((state) => state.run?.options.mode)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (startedAt === undefined) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [startedAt])
  if (startedAt === undefined) return null
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000))
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
  return (
    <span className="text-xs text-warning" role="status" data-testid="header-running">
      ● {t(mode === 'check' ? 'header.runningCheck' : 'header.runningRun')} · {clock}
    </span>
  )
}

/**
 * The bar above everything: logo, project and open file, the server the work is aimed at, and
 * the two ways into a run. Check and Run open the Run area with the form in that mode, as in
 * the mockups; the form there still starts the run.
 */
export function AppHeader() {
  const { t } = useTranslation()
  const theme = useThemeStore((state) => state.theme)
  const project = useProjectStore((state) => state.project)
  const filePath = useEditorStore(
    (state) => state.tabs.find((tab) => tab.id === state.activeId)?.path,
  )
  const target = useNavigationStore((state) => state.target)
  const setTarget = useNavigationStore((state) => state.setTarget)
  const openRun = useNavigationStore((state) => state.openRun)
  const model = useInventoryModel()
  const path = project?.path

  useInventoryForHeader(path)
  // Another project starts with all servers.
  useEffect(() => setTarget(''), [path, setTarget])

  const names = model
    ? [...Object.keys(model.groups).filter((g) => g !== 'all'), ...Object.keys(model.hosts)]
    : []
  // A server the inventory no longer has (the file changed) must not stay selected unseen.
  const known = target === '' || names.includes(target)

  return (
    <header
      className="flex h-10 shrink-0 items-center gap-4 border-b bg-rail px-4 text-[13px]"
      data-testid="app-header"
    >
      <div className="flex items-center gap-2">
        <img
          src={theme === 'dark' ? markOnDark : markOnLight}
          alt=""
          width={18}
          height={18}
          draggable={false}
        />
        <span className="font-display font-semibold">
          {t('app.name')}
          <span className="text-brand-signal-red">.</span>
        </span>
      </div>
      {project && (
        <span className="min-w-0 truncate text-muted-foreground" data-testid="header-location">
          {project.name}
          {filePath && ` · ${filePath}`}
        </span>
      )}
      <div className="flex-1" />
      <RunningIndicator />
      {project && (
        <>
          <label className="flex items-center gap-2 text-muted-foreground">
            {t('header.target')}
            <select
              value={known ? target : ''}
              onChange={(event) => setTarget(event.target.value)}
              className="h-7 rounded-md border bg-card px-2 text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              data-testid="header-target"
            >
              <option value="">{t('run.form.all')}</option>
              {names.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => openRun('check')}
            className="h-8 rounded-md border border-primary px-3 font-medium text-primary outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
            data-testid="header-check"
          >
            {t('header.check')}
          </button>
          <button
            type="button"
            onClick={() => openRun('run')}
            className="flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 font-semibold text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-[3px] focus-visible:ring-ring/50"
            data-testid="header-run"
          >
            <Play className="size-3.5 fill-current" aria-hidden />
            {t('header.run')}
          </button>
        </>
      )}
    </header>
  )
}
