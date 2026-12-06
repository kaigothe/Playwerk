import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Circle, Plug, PlugZap, Plus, RefreshCw, Search, X } from 'lucide-react'
import { environmentStyle } from '@shared/environments'
import { classifyTerminalError } from '@shared/terminal'
import { EnvironmentBadge } from '@renderer/components/environments/environment-badge'
import { ProductionDialog, PromptDialog } from '@renderer/components/terminal/terminal-dialogs'
import { RecordingsPanel } from '@renderer/components/terminal/recordings-panel'
import { TerminalPane } from '@renderer/components/terminal/terminal-pane'
import { searchers } from '@renderer/components/terminal/terminal-registry'
import { Button } from '@renderer/components/ui/button'
import { useHostEnvironments, useInventoryModel } from '@renderer/hooks/use-environments'
import { useOpenTerminal } from '@renderer/hooks/use-open-terminal'
import { cn } from '@renderer/lib/utils'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useTerminalStore, type TerminalTab } from '@renderer/stores/terminal-store'

function TabButton({ tab, active }: { tab: TerminalTab; active: boolean }) {
  const { t } = useTranslation()
  const environments = useHostEnvironments()
  const env = environments[tab.host]?.environment
  const activate = useTerminalStore((state) => state.activate)
  const close = useTerminalStore((state) => state.close)
  return (
    <div
      className={cn(
        'flex items-center gap-1 rounded-t-md border border-b-0 px-2 py-1 text-sm',
        active ? 'bg-background' : 'bg-muted/40 text-muted-foreground',
        env && active && environmentStyle[env.color].frame,
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        onClick={() => activate(tab.key)}
        className="flex items-center gap-1.5 outline-none"
        data-testid={`terminal-tab-${tab.host}`}
        data-state={tab.state}
      >
        {env && (
          <span
            className={cn('size-2 rounded-full', environmentStyle[env.color].dot)}
            title={env.name}
            aria-hidden
          />
        )}
        {tab.host}
        {tab.state === 'connecting' && (
          <span className="text-xs text-muted-foreground">{t('terminal.state.connecting')}</span>
        )}
        {(tab.state === 'closed' || tab.state === 'error') && (
          <span className="text-xs text-destructive">{t(`terminal.state.${tab.state}`)}</span>
        )}
      </button>
      <button
        type="button"
        onClick={() => close(tab.key)}
        aria-label={t('terminal.closeTab', { host: tab.host })}
        className="rounded p-0.5 hover:bg-accent"
        data-testid={`terminal-close-${tab.host}`}
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  )
}

function NewTerminal() {
  const { t } = useTranslation()
  const model = useInventoryModel()
  const openTerminal = useOpenTerminal()
  const hosts = useMemo(() => Object.keys(model?.hosts ?? {}).sort(), [model])
  return (
    <select
      value=""
      onChange={(event) => event.target.value && openTerminal(event.target.value)}
      aria-label={t('terminal.new')}
      className="h-8 rounded-md border bg-background px-2 text-sm"
      data-testid="terminal-new"
    >
      <option value="">{t('terminal.new')}</option>
      {hosts.map((host) => (
        <option key={host} value={host}>
          {host}
        </option>
      ))}
    </select>
  )
}

function ErrorBox({ tab }: { tab: TerminalTab }) {
  const { t } = useTranslation()
  const reconnect = useTerminalStore((state) => state.reconnect)
  if (tab.state !== 'error' && tab.state !== 'closed') return null
  const kind = tab.error ? classifyTerminalError(tab.error.code) : undefined
  return (
    <div
      className="flex items-center gap-3 border-t bg-muted/50 px-3 py-2 text-sm"
      role="status"
      data-testid="terminal-notice"
    >
      <span className="mr-auto">
        {tab.state === 'closed' ? t('terminal.ended') : t(`terminal.error.${kind ?? 'failed'}`)}
        {tab.error && (
          <span className="ml-2 text-muted-foreground" data-testid="terminal-error-detail">
            {tab.error.message}
          </span>
        )}
      </span>
      {/* A changed host key is not something a retry fixes. */}
      {tab.error?.code !== 'host-key-changed' && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => reconnect(tab.key)}
          data-testid="terminal-reconnect"
        >
          <RefreshCw aria-hidden />
          {t('terminal.reconnect')}
        </Button>
      )}
    </div>
  )
}

function SearchBar({ tab }: { tab: TerminalTab }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  return (
    <div className="flex items-center gap-1">
      <Search className="size-3.5 text-muted-foreground" aria-hidden />
      <input
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          searchers.get(tab.key)?.findNext(event.target.value, { incremental: true })
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          const search = searchers.get(tab.key)
          if (event.shiftKey) search?.findPrevious(text)
          else search?.findNext(text)
        }}
        placeholder={t('terminal.search')}
        aria-label={t('terminal.search')}
        className="h-8 w-40 rounded-md border bg-background px-2 text-sm"
        data-testid="terminal-search"
      />
    </div>
  )
}

export function TerminalView() {
  const { t } = useTranslation()
  const tabs = useTerminalStore((state) => state.tabs)
  const activeKey = useTerminalStore((state) => state.activeKey)
  const connected = useTerminalStore((state) => state.connected)
  const disconnect = useTerminalStore((state) => state.disconnect)
  const refresh = useTerminalStore((state) => state.refreshConnected)
  const recordNext = useTerminalStore((state) => state.recordNext)
  const setRecordNext = useTerminalStore((state) => state.setRecordNext)
  const toggleRecording = useTerminalStore((state) => state.toggleRecording)
  const [panel, setPanel] = useState<'terminals' | 'recordings'>('terminals')
  const environments = useHostEnvironments()
  const path = useProjectStore((state) => state.project?.path)
  const active = tabs.find((tab) => tab.key === activeKey)

  // The list of hosts for the picker needs the inventory.
  useEffect(() => {
    if (!path) return
    const store = useInventoryStore.getState()
    store.begin(path)
    if (!store.result && !store.loading) void store.init()
  }, [path])
  useEffect(() => {
    void refresh()
  }, [refresh])

  const env = active ? environments[active.host]?.environment : undefined
  return (
    <div className="flex h-full flex-col" data-testid="terminal-view">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <h1 className="mr-2 font-display text-lg">{t('terminal.title')}</h1>
        <NewTerminal />
        <label className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={recordNext}
            onChange={(event) => setRecordNext(event.target.checked)}
            data-testid="terminal-record-next"
          />
          {t('terminal.recordNext')}
        </label>
        {active && <EnvironmentBadge value={environments[active.host]} />}
        {active && active.state === 'open' && (
          <button
            type="button"
            onClick={() => void toggleRecording(active.key)}
            aria-pressed={active.recording}
            title={t('terminal.rec.toggleHint')}
            className={cn(
              'flex items-center gap-1 rounded-md border px-2 py-1 text-xs',
              active.recording && 'border-destructive text-destructive',
            )}
            data-testid="terminal-record"
            data-recording={active.recording}
          >
            <Circle className={cn('size-3', active.recording && 'fill-current')} aria-hidden />
            {active.recording ? t('terminal.rec.on') : t('terminal.rec.off')}
          </button>
        )}
        <span className="mr-auto" />
        {active && <SearchBar tab={active} />}
        <span className="text-xs text-muted-foreground" data-testid="terminal-connected">
          {t('terminal.connected', { count: connected.length })}
        </span>
        {active && connected.includes(active.host) && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void disconnect(active.host)}
            data-testid="terminal-disconnect"
          >
            <Plug aria-hidden />
            {t('terminal.disconnect', { host: active.host })}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={connected.length === 0}
          onClick={() => void disconnect()}
          data-testid="terminal-disconnect-all"
        >
          <PlugZap aria-hidden />
          {t('terminal.disconnectAll')}
        </Button>
      </header>
      <div className="flex gap-1 border-b px-3" role="tablist" aria-label={t('terminal.title')}>
        {(['terminals', 'recordings'] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={panel === name}
            onClick={() => setPanel(name)}
            className={cn(
              'border-b-2 px-3 py-1.5 text-sm',
              panel === name ? 'border-primary' : 'border-transparent text-muted-foreground',
            )}
            data-testid={`terminal-panel-${name}`}
          >
            {t(`terminal.panel.${name}`)}
          </button>
        ))}
      </div>
      {panel === 'recordings' && <RecordingsPanel />}
      <div className={cn('flex min-h-0 flex-1 flex-col', panel === 'recordings' && 'hidden')}>
        {tabs.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
            <Plus className="size-6" aria-hidden />
            <p>{t('terminal.empty')}</p>
          </div>
        ) : (
          <>
            <div className="flex gap-1 px-3 pt-2" role="tablist">
              {tabs.map((tab) => (
                <TabButton key={tab.key} tab={tab} active={tab.key === activeKey} />
              ))}
            </div>
            <div
              className={cn(
                'relative min-h-0 flex-1 border-2',
                env ? environmentStyle[env.color].frame : 'border-transparent',
              )}
              data-testid="terminal-frame"
              data-environment={env?.name}
            >
              {tabs.map((tab) => (
                <div
                  key={tab.key}
                  className={cn('absolute inset-0', tab.key !== activeKey && 'hidden')}
                >
                  <TerminalPane tab={tab} active={tab.key === activeKey} />
                </div>
              ))}
            </div>
            {active && <ErrorBox tab={active} />}
          </>
        )}
      </div>
      {tabs.map((tab) => (tab.prompt ? <PromptDialog key={tab.key} tab={tab} /> : null))}
      <ProductionDialog />
    </div>
  )
}
