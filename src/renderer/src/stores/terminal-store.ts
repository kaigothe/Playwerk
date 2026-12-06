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
  connection?: ConnectionSummary | undefined
  error?: { code: TerminalErrorCode; message: string } | undefined
  /** A question of the connection, waiting for the user. */
  prompt?: { promptId: string; prompt: TerminalPrompt } | undefined
}

interface TerminalStoreState {
  tabs: TerminalTab[]
  activeKey: string | undefined
  /** A protected (production) host the user still has to confirm. */
  confirming: { host: string; source?: string } | undefined
  /** Servers with an open connection. */
  connected: string[]
  open: (host: string, source?: string) => string
  askConfirmation: (host: string, source?: string) => void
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
  open: (host, source) => {
    const key = `terminal-${++counter}`
    const tab: TerminalTab = {
      key,
      host,
      ...(source && { source }),
      state: 'connecting',
      attempt: 0,
    }
    set((state) => ({ tabs: [...state.tabs, tab], activeKey: key, confirming: undefined }))
    return key
  },
  askConfirmation: (host, source) => set({ confirming: { host, ...(source && { source }) } }),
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
