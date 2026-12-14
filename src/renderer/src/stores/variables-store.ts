import { create } from 'zustand'
import type { HostResolution } from '@shared/project-model/precedence'
import type { HostVariablesResult } from '@shared/project-model/query'
import type { LiveFactsResult, LiveHostResult } from '@shared/live'
import { unwrap } from '@renderer/lib/ipc'

interface VariablesState {
  host: string | undefined
  result: HostVariablesResult | undefined
  loading: boolean
  failed: boolean
  search: string
  onlyOverridden: boolean
  onlyUncertain: boolean
  /** The variable whose definitions are shown in the detail. */
  selected: string | undefined
  forProject: string | undefined
  /** What Ansible says about the chosen host; loaded only on request. */
  live: LiveHostResult | undefined
  liveLoading: boolean
  liveFailed: boolean
  facts: LiveFactsResult | undefined
  factsLoading: boolean
  factsFailed: boolean
  factsSearch: string
  tab: 'variables' | 'facts' | 'library' | 'graph' | 'compare' | 'cleanup'
  /** Vault values the user chose to show, by variable name: the clear text. */
  revealed: Record<string, string>

  loadLive: () => Promise<void>
  loadFacts: (refresh: boolean) => Promise<void>
  reveal: (name: string, ciphertext: string) => Promise<'ok' | 'locked' | 'failed'>
  revealHidden: (name: string) => Promise<'ok' | 'failed'>
  setTab: (tab: 'variables' | 'facts' | 'library' | 'graph' | 'compare' | 'cleanup') => void
  setFactsSearch: (search: string) => void
  begin: (project: string) => void
  choose: (host: string) => Promise<void>
  reload: () => Promise<void>
  /** Reads the chosen host again after the files changed, without touching selection, search or live values. */
  refreshQuiet: () => Promise<void>
  /** Does `refreshQuiet` once for a burst of changes. */
  scheduleRefresh: () => void
  select: (name: string | undefined) => void
  setSearch: (search: string) => void
  setOnlyOverridden: (value: boolean) => void
  setOnlyUncertain: (value: boolean) => void
}

const initial = {
  host: undefined,
  result: undefined,
  loading: false,
  failed: false,
  search: '',
  onlyOverridden: false,
  onlyUncertain: false,
  selected: undefined,
  forProject: undefined,
  live: undefined,
  liveLoading: false,
  liveFailed: false,
  facts: undefined,
  factsLoading: false,
  factsFailed: false,
  factsSearch: '',
  tab: 'variables' as const,
  revealed: {},
}

let serial = 0
let liveSerial = 0
let factsSerial = 0
let quietSerial = 0
let refreshTimer: ReturnType<typeof setTimeout> | undefined
/** Changes that come in a burst are read once, this long after the last one. */
const REFRESH_DELAY_MS = 500

export const useVariablesStore = create<VariablesState>()((set, get) => ({
  ...initial,

  begin(project) {
    if (get().forProject !== project) set({ ...initial, forProject: project })
  },

  async choose(host) {
    const mine = ++serial
    // Another host: what was loaded for the old one no longer applies.
    liveSerial++
    factsSerial++
    set({
      host,
      loading: true,
      failed: false,
      selected: undefined,
      live: undefined,
      liveLoading: false,
      liveFailed: false,
      facts: undefined,
      factsLoading: false,
      factsFailed: false,
      revealed: {},
    })
    try {
      const result = await unwrap(window.playwerk.model.host({ host }))
      if (mine === serial) set({ result, loading: false })
    } catch (error) {
      console.error('Could not resolve the variables of the host', error)
      if (mine === serial) set({ loading: false, failed: true })
    }
  },

  async reload() {
    const { host } = get()
    if (host) await get().choose(host)
  },

  async refreshQuiet() {
    const { host, loading } = get()
    // Nothing chosen yet, or the host is being read right now (that read sees the new files).
    if (!host || loading) return
    const mine = ++quietSerial
    const chosenSerial = serial
    try {
      const result = await unwrap(window.playwerk.model.host({ host }))
      // Another host was chosen meanwhile: this answer is for the old one.
      if (mine === quietSerial && chosenSerial === serial && get().host === host) set({ result })
    } catch (error) {
      console.error('Could not read the variables of the host again', error)
    }
  },

  scheduleRefresh() {
    clearTimeout(refreshTimer)
    if (!get().host) return
    refreshTimer = setTimeout(() => void get().refreshQuiet(), REFRESH_DELAY_MS)
  },

  async loadLive() {
    const { host } = get()
    if (!host) return
    const mine = ++liveSerial
    set({ liveLoading: true, liveFailed: false })
    try {
      const live = await unwrap(window.playwerk.live.host({ host }))
      if (mine === liveSerial) set({ live, liveLoading: false, revealed: {} })
    } catch (error) {
      console.error('Could not load the live values of the host', error)
      if (mine === liveSerial) set({ liveLoading: false, liveFailed: true })
    }
  },

  async loadFacts(refresh) {
    const { host } = get()
    if (!host) return
    const mine = ++factsSerial
    set({ factsLoading: true, factsFailed: false })
    try {
      const facts = await unwrap(window.playwerk.live.facts({ host, refresh }))
      if (mine === factsSerial) set({ facts, factsLoading: false })
    } catch (error) {
      console.error('Could not load the facts of the host', error)
      if (mine === factsSerial) set({ factsLoading: false, factsFailed: true })
    }
  },

  async reveal(name, ciphertext) {
    try {
      const result = await unwrap(window.playwerk.vault.decryptValue({ ciphertext }))
      if (result.status === 'ok') {
        set((state) => ({ revealed: { ...state.revealed, [name]: result.text } }))
        return 'ok'
      }
      return result.status === 'locked' ? 'locked' : 'failed'
    } catch (error) {
      console.error('Could not show the vault value', error)
      return 'failed'
    }
  },

  async revealHidden(name) {
    const { host } = get()
    if (!host) return 'failed'
    try {
      const result = await unwrap(window.playwerk.live.reveal({ host, name }))
      if (result.status !== 'ok') return 'failed'
      set((state) => ({ revealed: { ...state.revealed, [name]: result.text } }))
      return 'ok'
    } catch (error) {
      console.error('Could not show the held-back value', error)
      return 'failed'
    }
  },

  setTab: (tab) => set({ tab }),
  setFactsSearch: (factsSearch) => set({ factsSearch }),
  select: (selected) => set({ selected }),
  setSearch: (search) => set({ search }),
  setOnlyOverridden: (onlyOverridden) => set({ onlyOverridden }),
  setOnlyUncertain: (onlyUncertain) => set({ onlyUncertain }),
}))

/** The resolution, when the answer holds one. */
export function resolutionOf(result: HostVariablesResult | undefined): HostResolution | undefined {
  return result?.status === 'ok' ? result.resolution : undefined
}
