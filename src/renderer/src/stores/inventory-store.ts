import { create } from 'zustand'
import type { InventoryResult } from '@shared/inventory'
import { unwrap } from '@renderer/lib/ipc'
import { useVaultStore } from './vault-store'

export type InventorySelection = { kind: 'host' | 'group'; name: string } | undefined

interface InventoryState {
  sources: string[]
  /** The inventory being shown (project-relative). */
  source: string | undefined
  result: InventoryResult | undefined
  loading: boolean
  /** The window could not even ask (not an Ansible message). */
  failed: boolean
  search: string
  selection: InventorySelection

  /** Looks for the project's inventories and shows the preferred one. */
  init: () => Promise<void>
  choose: (source: string) => Promise<void>
  reload: () => Promise<void>
  /** A file in the project was saved: reload if it belongs to the inventory shown. */
  fileSaved: (path: string) => void
  setSearch: (search: string) => void
  select: (selection: InventorySelection) => void
  reset: () => void
}

const initial: Pick<
  InventoryState,
  'sources' | 'source' | 'result' | 'loading' | 'failed' | 'search' | 'selection'
> = {
  sources: [],
  source: undefined,
  result: undefined,
  loading: false,
  failed: false,
  search: '',
  selection: undefined,
}

/** The folder an inventory's files live in: the inventory itself, or the folder of an inventory file. */
export function inventoryFolder(source: string): string {
  const last = source.split('/').pop() ?? ''
  return last.includes('.') ? source.split('/').slice(0, -1).join('/') : source
}

let requestSerial = 0

export const useInventoryStore = create<InventoryState>()((set, get) => {
  const load = async (source: string): Promise<void> => {
    const serial = ++requestSerial
    set({ source, loading: true, failed: false })
    try {
      const result = await unwrap(window.playwerk.inventory.load({ source }))
      // A newer request (another inventory, a reload) wins.
      if (serial !== requestSerial) return
      const { selection } = get()
      const stillThere =
        result.status === 'ok' &&
        selection !== undefined &&
        (selection.kind === 'host'
          ? selection.name in result.model.hosts
          : selection.name in result.model.groups)
      set({ result, loading: false, ...(!stillThere && { selection: undefined }) })
    } catch (error) {
      if (serial !== requestSerial) return
      console.error('Could not load the inventory', error)
      set({ loading: false, failed: true })
    }
  }

  return {
    ...initial,

    async init() {
      try {
        const { sources, preferred } = await unwrap(window.playwerk.inventory.sources())
        set({ sources })
        const keep = get().source
        const next = keep && sources.includes(keep) ? keep : (preferred ?? sources[0])
        if (next) await load(next)
        else set({ source: undefined, result: undefined })
      } catch (error) {
        console.error('Could not look for inventories', error)
        set({ failed: true })
      }
    },

    choose: (source) => load(source),

    async reload() {
      const { source } = get()
      if (source) await load(source)
    },

    fileSaved(path) {
      const { source, result } = get()
      if (!source || !result) return
      const folder = inventoryFolder(source)
      if (path === source || path.startsWith(`${folder}/`)) void get().reload()
    },

    setSearch: (search) => set({ search }),
    select: (selection) => set({ selection }),
    reset: () => {
      requestSerial++
      set({ ...initial })
    },
  }
})

// Unlocking a vault lets an inventory that waited for it load.
useVaultStore.subscribe((state, previous) => {
  const unlockedNow = state.status?.ids.filter((id) => id.unlocked).length ?? 0
  const before = previous.status?.ids.filter((id) => id.unlocked).length ?? 0
  if (unlockedNow !== before && useInventoryStore.getState().result?.status === 'vault-locked') {
    void useInventoryStore.getState().reload()
  }
})
