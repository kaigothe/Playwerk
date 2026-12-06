import { create } from 'zustand'
import type { ConnectionSummary, TerminalErrorCode, TerminalPrompt } from '@shared/terminal'

/*
 * The terminals the user opened: one tab per terminal (several per server are fine). The text
 * of a terminal lives in its xterm instance, not here; the store holds what the tab bar and the
 * dialogs need.
 */

export type TerminalState = 'connecting' | 'open' | 'closed' | 'error'

export interface TerminalTab {
  key: string
  host: string
  source?: string | undefined
  state: TerminalState
  /** Counts reconnects: the pane opens a new connection when it changes. */
  attempt: number
  /** The session is recorded (asked for at the start, then as the server says; the user can switch it). */
  recording: boolean
  /** What the user wants: used again when the terminal reconnects. */
  wantRecording: boolean
  /** The main process's id of the running terminal. */
  sessionId?: string | undefined
  connection?: ConnectionSummary | undefined
  error?: { code: TerminalErrorCode; message: string } | undefined
  /** A question of the connection, waiting for the user. */
  prompt?: { promptId: string; prompt: TerminalPrompt } | undefined
}

interface TerminalStoreState {
  tabs: TerminalTab[]
  activeKey: string | undefined
  /** A protected (production) host the user still has to confirm. */
  confirming: { host: string; source?: string; record: boolean } | undefined
  /** Servers with an open connection. */
  connected: string[]
  /** The checkbox of the terminal area: record the next terminals (protected servers are recorded anyway). */
  recordNext: boolean
  setRecordNext: (on: boolean) => void
  open: (host: string, source?: string, record?: boolean) => string
  toggleRecording: (key: string) => Promise<void>
  askConfirmation: (host: string, source?: string, record?: boolean) => void
  cancelConfirmation: () => void
  activate: (key: string) => void
  close: (key: string) => void
  reconnect: (key: string) => void
  patch: (key: string, change: Partial<TerminalTab>) => void
  refreshConnected: () => Promise<void>
  disconnect: (host?: string) => Promise<void>
}

let counter = 0

export const useTerminalStore = create<TerminalStoreState>()((set, get) => ({
  tabs: [],
  activeKey: undefined,
  confirming: undefined,
  connected: [],
  recordNext: false,
  setRecordNext: (recordNext) => set({ recordNext }),
  toggleRecording: async (key) => {
    const tab = get().tabs.find((candidate) => candidate.key === key)
    if (!tab?.sessionId) return
    const result = await window.playwerk.terminal.record({ id: tab.sessionId, on: !tab.recording })
    if (result.ok) get().patch(key, { recording: result.value, wantRecording: result.value })
  },
  open: (host, source, record = false) => {
    const key = `terminal-${++counter}`
    const tab: TerminalTab = {
      key,
      host,
      ...(source && { source }),
      state: 'connecting',
      attempt: 0,
      recording: false,
      wantRecording: record,
    }
    set((state) => ({ tabs: [...state.tabs, tab], activeKey: key, confirming: undefined }))
    return key
  },
  askConfirmation: (host, source, record = false) =>
    set({ confirming: { host, ...(source && { source }), record } }),
  cancelConfirmation: () => set({ confirming: undefined }),
  activate: (activeKey) => set({ activeKey }),
  close: (key) =>
    set((state) => {
      const tabs = state.tabs.filter((tab) => tab.key !== key)
      const index = state.tabs.findIndex((tab) => tab.key === key)
      const activeKey =
        state.activeKey === key
          ? (tabs[Math.min(index, tabs.length - 1)]?.key ?? undefined)
          : state.activeKey
      return { tabs, activeKey }
    }),
  reconnect: (key) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.key === key
          ? {
              ...tab,
              state: 'connecting',
              attempt: tab.attempt + 1,
              error: undefined,
              prompt: undefined,
            }
          : tab,
      ),
    })),
  patch: (key, change) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.key === key ? { ...tab, ...change } : tab)),
    })),
  refreshConnected: async () => {
    const result = await window.playwerk.terminal.connected()
    if (result.ok) set({ connected: result.value })
  },
  disconnect: async (host) => {
    await window.playwerk.terminal.disconnect(host === undefined ? {} : { host })
    await get().refreshConnected()
  },
}))
