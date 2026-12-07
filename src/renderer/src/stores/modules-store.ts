import { create } from 'zustand'
import type { IpcErrorCode } from '@shared/ipc/contract'
import type {
  DetailReply,
  AiSearchState,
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
  /** What the search by meaning is doing, and which hits it brought in. */
  ai: AiSearchState
  aiHits: Set<string>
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
  /** The state of the AI search changed (the model came up, the vectors are ready): the search is asked again. */
  onAi: (ai: AiSearchState) => void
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
  ai: { state: 'off' },
  aiHits: new Set(),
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
      if (serial === searchSerial)
        set({
          reply,
          error: undefined,
          status: reply.status,
          ai: reply.ai,
          aiHits: new Set(reply.aiHits ?? []),
        })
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

  onAi(ai) {
    const before = get().ai
    set({ ai })
    // The meaning can be used now (or no longer): the list is asked for again, if there is a request.
    if (ai.state === 'ready' && before.state !== 'ready' && get().query.trim() !== '')
      void get().search()
  },

  async rebuild() {
    try {
      await unwrap(window.playwerk.modules.rebuild(undefined))
    } catch (error) {
      set({ error: error instanceof IpcCallError ? error.code : 'internal' })
    }
  },
}))
