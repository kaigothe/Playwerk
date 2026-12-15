import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { FileCode2, Lock, PanelRightOpen, TriangleAlert, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { errorMessageKey } from '@renderer/lib/ipc'
import { cn } from '@renderer/lib/utils'
import { useEditorStore, type EditorTab } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useVaultStore } from '@renderer/stores/vault-store'
import { EncryptValueDialog, ShowValueDialog } from '@renderer/components/vault/value-dialogs'
import { SnippetDialogs } from '@renderer/components/snippets/snippet-dialogs'
import { RenameDialog } from '@renderer/components/refactor/rename-dialog'
import { CloseDialog } from './close-dialog'
import { EditorSidePanel } from './side-panel'
import { BuilderView } from '@renderer/components/builder/builder-view'
import { languageFor } from '@renderer/editor/languages'
import { MonacoHost } from './monaco-host'

function TabBar() {
  const { t } = useTranslation()
  const tabs = useEditorStore((state) => state.tabs)
  const activeId = useEditorStore((state) => state.activeId)
  const activate = useEditorStore((state) => state.activate)
  const requestClose = useEditorStore((state) => state.requestClose)

  return (
    <div
      role="tablist"
      aria-label={t('editor.tabs')}
      className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b bg-rail"
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId
        return (
          <div
            key={tab.id}
            className={cn(
              'group flex shrink-0 items-center text-[13px]',
              active ? 'pw-active-tab' : 'text-muted-foreground hover:bg-accent/40',
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              title={tab.path}
              data-testid={`tab-${tab.path}`}
              onClick={() => activate(tab.id)}
              onAuxClick={(event) => event.button === 1 && requestClose(tab.id)}
              className="flex items-center gap-2 py-1.5 pr-1 pl-3 outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60"
            >
              {tab.vaultId !== undefined && (
                <Lock
                  className="size-3"
                  aria-label={t('editor.vaultBadge')}
                  data-testid="vault-badge"
                />
              )}
              <span>{tab.name}</span>
              {tab.dirty && (
                <span
                  className="size-2 rounded-full bg-primary"
                  title={t('editor.unsaved')}
                  aria-label={t('editor.unsaved')}
                  data-testid="dirty-marker"
                />
              )}
            </button>
            <button
              type="button"
              onClick={() => requestClose(tab.id)}
              aria-label={t('editor.close', { name: tab.name })}
              title={t('editor.close', { name: tab.name })}
              data-testid={`close-${tab.path}`}
              className="mr-1 rounded-sm p-1 opacity-60 outline-none hover:bg-accent hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-[2px] focus-visible:ring-ring/60"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        )
      })}
      <ViewSwitch />
      <PanelToggle />
    </div>
  )
}

/** Text or building blocks, for a YAML file that is shown as text. */
function ViewSwitch() {
  const { t } = useTranslation()
  const tabs = useEditorStore((state) => state.tabs)
  const activeId = useEditorStore((state) => state.activeId)
  const view = useEditorStore((state) => state.view)
  const setView = useEditorStore((state) => state.setView)
  const active = tabs.find((tab) => tab.id === activeId)
  if (!active || active.status !== 'text' || active.vaultId !== undefined) return null
  if (languageFor(active.path) !== 'yaml') return null
  return (
    <div
      role="group"
      aria-label={t('builder.view')}
      className="ml-auto flex items-center gap-1 px-2"
    >
      {(['editor', 'split', 'builder'] as const).map((id) => (
        <button
          key={id}
          type="button"
          aria-pressed={view === id}
          onClick={() => setView(id)}
          data-testid={`view-${id}`}
          className={cn(
            'rounded-md px-2 py-0.5 text-xs outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60',
            view === id
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground hover:bg-accent/50',
          )}
        >
          {t(`builder.view_${id}`)}
        </button>
      ))}
    </div>
  )
}

/** At the right end of the tab bar: opens the side panel again after it was closed. */
function PanelToggle() {
  const { t } = useTranslation()
  const panel = useNavigationStore((state) => state.editorPanel)
  const setPanel = useNavigationStore((state) => state.setEditorPanel)
  if (panel) return null
  return (
    <button
      type="button"
      onClick={() => setPanel('lint')}
      aria-label={t('editor.panel.open')}
      title={t('editor.panel.open')}
      data-testid="panel-open"
      className="px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[2px] focus-visible:ring-ring/60"
    >
      <PanelRightOpen className="size-4" aria-hidden />
    </button>
  )
}

/** Says that the file changed on disk, or is gone, and what can be done. */
function ExternalBanner({ tab }: { tab: EditorTab }) {
  const { t } = useTranslation()
  const reload = useEditorStore((state) => state.reload)
  const overwrite = useEditorStore((state) => state.overwrite)
  const closeTab = useEditorStore((state) => state.closeTab)
  if (tab.external === 'none') return null

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 border-b bg-accent px-3 py-2 text-sm"
      data-testid="external-banner"
    >
      <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
      <span className="mr-auto">
        {tab.external === 'deleted' ? t('editor.external.deleted') : t('editor.external.changed')}
      </span>
      {tab.external === 'changed' && (
        <Button size="sm" variant="outline" onClick={() => void reload(tab.id)}>
          {t('editor.external.reload')}
        </Button>
      )}
      <Button size="sm" onClick={() => void overwrite(tab.id)}>
        {tab.external === 'deleted'
          ? t('editor.external.saveAgain')
          : t('editor.external.keepMine')}
      </Button>
      {tab.external === 'deleted' && (
        <Button size="sm" variant="ghost" onClick={() => closeTab(tab.id)}>
          {t('editor.external.closeTab')}
        </Button>
      )}
    </div>
  )
}

function Notice({ tab }: { tab: EditorTab }) {
  const { t } = useTranslation()
  const closeTab = useEditorStore((state) => state.closeTab)
  const ask = useVaultStore((state) => state.ask)

  if (tab.status === 'loading') {
    return (
      <Busy
        label={t('editor.loading')}
        className="p-6 text-muted-foreground"
        testId="editor-loading"
      />
    )
  }
  const isVault = tab.status === 'vault' || tab.status === 'vault-wrong'
  const Icon = isVault ? Lock : FileCode2
  const text =
    tab.status === 'error' && tab.error
      ? t(errorMessageKey(tab.error))
      : t(`editor.notice.${tab.status as 'vault' | 'vault-wrong' | 'binary' | 'too-large'}`)

  return (
    <div
      className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
      data-testid={`notice-${tab.status}`}
    >
      <Icon className="size-8 text-muted-foreground" aria-hidden />
      <p className="max-w-md text-sm">{text}</p>
      {isVault && tab.vaultId !== undefined && (
        <Button size="sm" onClick={() => ask(tab.vaultId!)} data-testid="unlock-vault">
          {t('editor.unlockButton')}
        </Button>
      )}
      <Button variant="outline" size="sm" onClick={() => closeTab(tab.id)}>
        {t('editor.closeTab')}
      </Button>
    </div>
  )
}

/** The Editor area: tabs, the text of the active file, and what to do when it changed on disk. */
export function EditorView() {
  const { t } = useTranslation()
  const tabs = useEditorStore((state) => state.tabs)
  const activeId = useEditorStore((state) => state.activeId)
  const save = useEditorStore((state) => state.save)
  const active = tabs.find((tab) => tab.id === activeId)
  const view = useEditorStore((state) => state.view)
  const showBuilder =
    view !== 'editor' &&
    active?.status === 'text' &&
    active.vaultId === undefined &&
    languageFor(active.path) === 'yaml'

  // Cmd/Ctrl+S also when the focus is not in the text (on a tab, a banner).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 's' &&
        active?.status === 'text'
      ) {
        event.preventDefault()
        void save(active.id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, save])

  return (
    <section className="flex h-full min-w-0" aria-label={t('nav.editor')}>
      <div className="flex min-w-0 flex-1 flex-col">
        <TabBar />
        {!active && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <h1 className="font-display text-xl">{t('nav.editor')}</h1>
            <p className="max-w-md text-sm text-muted-foreground">{t('editor.empty')}</p>
          </div>
        )}
        {active && <ExternalBanner tab={active} />}
        {active && active.status === 'text' && (
          <div className="flex min-h-0 flex-1">
            {view !== 'builder' || !showBuilder ? (
              <div className="flex min-w-0 flex-1 flex-col">
                <MonacoHost
                  key="host"
                  tabId={active.id}
                  path={active.path}
                  onSave={() => void save(active.id)}
                />
              </div>
            ) : null}
            {showBuilder && (
              <div
                className={cn(
                  'flex min-w-0 flex-col',
                  view === 'split' ? 'w-1/2 border-l' : 'flex-1',
                )}
              >
                <BuilderView key={active.id} tabId={active.id} path={active.path} />
              </div>
            )}
          </div>
        )}
        {active && active.status !== 'text' && <Notice tab={active} />}
        {active?.status === 'text' && active.error && active.error !== 'conflict' && (
          <p
            className="border-t px-3 py-1.5 text-xs text-destructive"
            role="alert"
            data-testid="editor-error"
          >
            {t(errorMessageKey(active.error))}
          </p>
        )}
      </div>
      <EditorSidePanel />
      <SnippetDialogs />
      <RenameDialog />
      <CloseDialog />
      <ShowValueDialog />
      <EncryptValueDialog />
    </section>
  )
}
