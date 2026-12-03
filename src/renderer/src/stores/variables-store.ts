import { create } from 'zustand'
import type { HostResolution } from '@shared/project-model/precedence'
import type { HostVariablesResult } from '@shared/project-model/query'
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

  begin: (project: string) => void
  choose: (host: string) => Promise<void>
  reload: () => Promise<void>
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
}

let serial = 0

export const useVariablesStore = create<VariablesState>()((set, get) => ({
  ...initial,

  begin(project) {
    if (get().forProject !== project) set({ ...initial, forProject: project })
  },

  async choose(host) {
    const mine = ++serial
    set({ host, loading: true, failed: false, selected: undefined })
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

  select: (selected) => set({ selected }),
  setSearch: (search) => set({ search }),
  setOnlyOverridden: (onlyOverridden) => set({ onlyOverridden }),
  setOnlyUncertain: (onlyUncertain) => set({ onlyUncertain }),
}))

/** The resolution, when the answer holds one. */
export function resolutionOf(result: HostVariablesResult | undefined): HostResolution | undefined {
  return result?.status === 'ok' ? result.resolution : undefined
}
