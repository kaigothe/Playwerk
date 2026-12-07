import { create } from 'zustand'
import type { HostVariablesResult } from '@shared/project-model/query'
import type { LiveFactsResult, LiveHostResult } from '@shared/live'
import { unwrap } from '@renderer/lib/ipc'

/** What is known of one of the two servers; each part is loaded when asked for. */
export interface HostData {
  static?: HostVariablesResult | undefined
  live?: LiveHostResult | undefined
  facts?: LiveFactsResult | undefined
}

type Part = keyof HostData

interface CompareState {
  /** The two servers: left follows the variables view, right is chosen here. */
  left: string
  right: string
  data: Record<string, HostData>
  loading: Record<string, boolean>
  onlyDifferences: boolean
  category: '' | 'variables' | 'live' | 'facts'
  search: string

  /** Chooses the servers and reads their variables (from the files). */
  setHosts: (left: string, right: string) => Promise<void>
  /** Reads what Ansible reports, or the facts, for both servers. */
  loadLive: () => Promise<void>
  loadFacts: () => Promise<void>
  setOnlyDifferences: (value: boolean) => void
  setCategory: (category: '' | 'variables' | 'live' | 'facts') => void
  setSearch: (search: string) => void
  reset: () => void
}

const key = (host: string, part: Part) => `${host}\n${part}`
let serial = 0

export const useCompareStore = create<CompareState>()((set, get) => {
  /** Reads one part for one server; ignored if the choice of servers changed meanwhile. */
  const read = async (host: string, part: Part, mine: number): Promise<void> => {
    if (host === '') return
    set((state) => ({ loading: { ...state.loading, [key(host, part)]: true } }))
    try {
      const value =
        part === 'static'
          ? await unwrap(window.playwerk.model.host({ host }))
          : part === 'live'
            ? await unwrap(window.playwerk.live.host({ host }))
            : await unwrap(window.playwerk.live.facts({ host, refresh: false }))
      if (mine === serial)
        set((state) => ({
          data: { ...state.data, [host]: { ...state.data[host], [part]: value } },
        }))
    } catch (error) {
      console.error(`Could not read the ${part} part of ${host}`, error)
    } finally {
      set((state) => ({ loading: { ...state.loading, [key(host, part)]: false } }))
    }
  }

  return {
    left: '',
    right: '',
    data: {},
    loading: {},
    onlyDifferences: true,
    category: '',
    search: '',

    async setHosts(left, right) {
      const mine = ++serial
      set({ left, right, data: {}, loading: {} })
      await Promise.all([read(left, 'static', mine), read(right, 'static', mine)])
    },

    async loadLive() {
      const { left, right } = get()
      const mine = serial
      await Promise.all([read(left, 'live', mine), read(right, 'live', mine)])
    },

    async loadFacts() {
      const { left, right } = get()
      const mine = serial
      await Promise.all([read(left, 'facts', mine), read(right, 'facts', mine)])
    },

    setOnlyDifferences: (onlyDifferences) => set({ onlyDifferences }),
    setCategory: (category) => set({ category }),
    setSearch: (search) => set({ search }),
    reset: () => {
      serial++
      set({ left: '', right: '', data: {}, loading: {} })
    },
  }
})
