import { create } from 'zustand'
import type { IpcErrorCode } from '@shared/ipc/contract'
import type { EvaluateReply } from '@shared/template'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'

const KEY = 'playwerk.jinjaHistory'
export const MAX_HISTORY = 20

function readHistory(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string').slice(0, MAX_HISTORY)
      : []
  } catch {
    return []
  }
}

function writeHistory(history: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(history))
  } catch {
    // Not kept: the playground works without a history.
  }
}

interface JinjaState {
  input: string
  /** Empty: no server, only the own values. */
  host: string
  extraVars: string
  result: EvaluateReply | undefined
  running: boolean
  error: IpcErrorCode | undefined
  /** The last inputs that gave a result, the latest first. */
  history: string[]
  /** The names of the variables of the chosen server, for completion. */
  variableNames: string[]

  setInput: (input: string) => void
  setHost: (host: string) => void
  setExtraVars: (extraVars: string) => void
  evaluate: () => Promise<void>
  /** The names of the variables of a server (its inventory), for completion. */
  loadVariables: (host: string) => Promise<void>
  clearHistory: () => void
}

let serial = 0

export const useJinjaStore = create<JinjaState>()((set, get) => ({
  input: '',
  host: '',
  extraVars: '',
  result: undefined,
  running: false,
  error: undefined,
  history: readHistory(),
  variableNames: [],

  setInput: (input) => set({ input }),
  setHost(host) {
    set({ host, variableNames: [] })
    void get().loadVariables(host)
  },
  setExtraVars: (extraVars) => set({ extraVars }),

  async evaluate() {
    const { input, host, extraVars } = get()
    if (input.trim() === '') return
    const mine = ++serial
    set({ running: true, error: undefined })
    try {
      const result = await unwrap(
        window.playwerk.template.evaluate({
          input,
          ...(host !== '' && { host }),
          ...(extraVars.trim() !== '' && { extraVars }),
        }),
      )
      if (mine !== serial) return
      // What gave a result is worth coming back to; a mistake is not put in the history.
      const history =
        result.status === 'ok'
          ? [input, ...get().history.filter((entry) => entry !== input)].slice(0, MAX_HISTORY)
          : get().history
      writeHistory(history)
      set({ result, running: false, history })
    } catch (error) {
      if (mine === serial)
        set({ running: false, error: error instanceof IpcCallError ? error.code : 'internal' })
    }
  },

  async loadVariables(host) {
    if (host === '') return
    try {
      const live = await unwrap(window.playwerk.live.host({ host }))
      if (live.status === 'ok' && get().host === host)
        set({ variableNames: Object.keys(live.live.vars) })
    } catch {
      // Without the names there is just less to complete.
    }
  },

  clearHistory() {
    writeHistory([])
    set({ history: [] })
  },
}))
