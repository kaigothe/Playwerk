import { create } from 'zustand'
import type { IpcErrorCode } from '@shared/ipc/contract'
import type {
  DetailReply,
  IndexStatus,
  ModuleEntry,
  PluginType,
  SearchReply,
} from '@shared/modules'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'

interface ModulesState {
  query: string
  /** Empty for all collections. */
  collection: string
  /** Empty for all kinds. */
  type: PluginType | ''
  reply: SearchReply | undefined
  status: IndexStatus
  error: IpcErrorCode | undefined
  /** The entry whose documentation is shown. */
  selected: Pick<ModuleEntry, 'name' | 'type'> | undefined
  detail: DetailReply | 'loading' | undefined

  setQuery: (query: string) => void
  setCollection: (collection: string) => void
  setType: (type: PluginType | '') => void
  /** Asks for the hits of the current query and filters; the last ask wins. */
  search: () => Promise<void>
  select: (entry: Pick<ModuleEntry, 'name' | 'type'> | undefined) => Promise<void>
  /** The state of the index changed (from the stream). */
  onStatus: (status: IndexStatus) => void
  rebuild: () => Promise<void>
}

let searchSerial = 0
let detailSerial = 0

export const useModulesStore = create<ModulesState>()((set, get) => ({
  query: '',
  collection: '',
  type: '',
  reply: undefined,
  status: { state: 'idle' },
  error: undefined,
  selected: undefined,
  detail: undefined,

  setQuery: (query) => set({ query }),
  setCollection: (collection) => set({ collection }),
  setType: (type) => set({ type }),

  async search() {
    const serial = ++searchSerial
    const { query, collection, type } = get()
    try {
      const reply = await unwrap(
        window.playwerk.modules.search({
          query,
          ...(collection && { collection }),
          ...(type && { type }),
          limit: 200,
        }),
      )
      if (serial === searchSerial) set({ reply, error: undefined, status: reply.status })
    } catch (error) {
      if (serial === searchSerial)
        set({ error: error instanceof IpcCallError ? error.code : 'internal' })
    }
  },

  async select(entry) {
    const serial = ++detailSerial
    set({ selected: entry, detail: entry ? 'loading' : undefined })
    if (!entry) return
    try {
      const detail = await unwrap(window.playwerk.modules.detail(entry))
      if (serial === detailSerial) set({ detail })
    } catch (error) {
      if (serial === detailSerial) {
        set({ detail: { status: 'not-found' } })
        console.error('Could not read the documentation', error)
      }
    }
  },

  onStatus(status) {
    const before = get().status
    set({ status })
    // The names are there (the search can start), and again when everything is read.
    const namesRead =
      status.state === 'building' &&
      status.phase === 'details' &&
      !(before.state === 'building' && before.phase === 'details')
    if (namesRead || status.state === 'ready') void get().search()
  },

  async rebuild() {
    try {
      await unwrap(window.playwerk.modules.rebuild(undefined))
    } catch (error) {
      set({ error: error instanceof IpcCallError ? error.code : 'internal' })
    }
  },
}))
