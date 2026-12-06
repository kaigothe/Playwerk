import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { searchers } from './terminal-registry'
import { installStyleShim } from '@renderer/editor/style-shim'
import { useTerminalStore, type TerminalTab } from '@renderer/stores/terminal-store'
import { useThemeStore } from '@renderer/stores/theme-store'

const DARK = { background: '#0f1115', foreground: '#e6e6e6', cursor: '#e6e6e6' }
const LIGHT = {
  background: '#ffffff',
  foreground: '#1b1b1b',
  cursor: '#1b1b1b',
  selectionBackground: '#cfd8ff',
}

/**
 * One xterm bound to one terminal tab. It stays mounted while the tab is in the background,
 * so the scrollback is kept; the stream to the server is opened on mount and on reconnect.
 */
export function TerminalPane({ tab, active }: { tab: TerminalTab; active: boolean }) {
  const { t } = useTranslation()
  const theme = useThemeStore((state) => state.theme)
  const host = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | undefined>(undefined)
  const fitRef = useRef<FitAddon | undefined>(undefined)
  const sessionId = useRef('')
  const activeRef = useRef(active)
  useEffect(() => {
    activeRef.current = active
  })

  // The terminal itself, created once per tab.
  useEffect(() => {
    if (!host.current) return
    if (!import.meta.env.DEV) installStyleShim()
    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", ui-monospace, Menlo, monospace',
      fontSize: 13,
      scrollback: 5000,
      allowProposedApi: true,
      theme: useThemeStore.getState().theme === 'dark' ? DARK : LIGHT,
    })
    const fit = new FitAddon()
    const search = new SearchAddon()
    terminal.loadAddon(fit)
    terminal.loadAddon(search)
    terminal.loadAddon(new Unicode11Addon())
    terminal.unicode.activeVersion = '11'
    terminal.loadAddon(
      new WebLinksAddon((event, uri) => {
        event.preventDefault()
        if (uri.startsWith('https://')) void window.playwerk.shell.openExternal({ url: uri })
      }),
    )
    terminal.open(host.current)
    terminalRef.current = terminal
    fitRef.current = fit
    searchers.set(tab.key, search)

    const input = terminal.onData((data) => {
      if (sessionId.current) void window.playwerk.terminal.write({ id: sessionId.current, data })
    })
    const size = terminal.onResize(({ cols, rows }) => {
      if (sessionId.current)
        void window.playwerk.terminal.resize({ id: sessionId.current, cols, rows })
    })
    const observer = new ResizeObserver(() => {
      if (host.current && host.current.offsetParent !== null) fit.fit()
    })
    observer.observe(host.current)
    return () => {
      observer.disconnect()
      input.dispose()
      size.dispose()
      searchers.delete(tab.key)
      terminal.dispose()
      terminalRef.current = undefined
      fitRef.current = undefined
    }
  }, [tab.key])

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.options.theme = theme === 'dark' ? DARK : LIGHT
  }, [theme])

  // The connection: opened for each attempt, closed when the pane goes away or reconnects.
  useEffect(() => {
    const terminal = terminalRef.current
    const fit = fitRef.current
    if (!terminal || !fit) return
    const store = useTerminalStore.getState()
    if (host.current?.offsetParent !== null) fit.fit()
    sessionId.current = ''
    if (tab.attempt > 0) terminal.reset()
    const cancel = window.playwerk.terminal.open(
      {
        host: tab.host,
        ...(tab.source && { source: tab.source }),
        cols: Math.max(terminal.cols, 2),
        rows: Math.max(terminal.rows, 1),
        record:
          useTerminalStore.getState().tabs.find((t) => t.key === tab.key)?.wantRecording === true,
      },
      {
        onData: (event) => {
          switch (event.type) {
            case 'prompt':
              store.patch(tab.key, { prompt: { promptId: event.promptId, prompt: event.prompt } })
              break
            case 'ready':
              sessionId.current = event.id
              store.patch(tab.key, {
                state: 'open',
                sessionId: event.id,
                recording: event.recording,
                connection: event.connection,
                prompt: undefined,
              })
              void window.playwerk.terminal.resize({
                id: event.id,
                cols: Math.max(terminal.cols, 2),
                rows: Math.max(terminal.rows, 1),
              })
              void store.refreshConnected()
              if (activeRef.current) terminal.focus()
              break
            case 'data':
              terminal.write(event.data)
              break
            case 'closed':
              sessionId.current = ''
              store.patch(tab.key, { state: 'closed', recording: false })
              void store.refreshConnected()
              break
            case 'error':
              sessionId.current = ''
              store.patch(tab.key, {
                state: 'error',
                recording: false,
                error: { code: event.code, message: event.message },
                prompt: undefined,
              })
              break
          }
        },
        onError: (error) => {
          store.patch(tab.key, {
            state: 'error',
            error: { code: 'failed', message: error.message },
          })
        },
      },
    )
    return () => {
      cancel()
      sessionId.current = ''
    }
  }, [tab.attempt, tab.host, tab.source, tab.key])

  // Focus and size when the tab comes to the front.
  useEffect(() => {
    if (!active) return
    fitRef.current?.fit()
    terminalRef.current?.focus()
  }, [active])

  return (
    <div
      ref={host}
      className="h-full w-full p-2"
      role="application"
      aria-label={t('terminal.pane', { host: tab.host })}
      data-testid={`terminal-pane-${tab.key}`}
      data-state={tab.state}
    />
  )
}
