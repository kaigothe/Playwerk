import { create } from 'zustand'
import type {
  HostTestResult,
  InventoryChange,
  InventoryPreview,
  InventoryResult,
} from '@shared/inventory'
import { unwrap } from '@renderer/lib/ipc'
import { useVaultStore } from './vault-store'

export type InventorySelection = { kind: 'host' | 'group'; name: string } | undefined

export type InventoryForm =
  | { kind: 'host'; host?: string | undefined }
  | { kind: 'group'; op: 'add' | 'rename' | 'move'; name?: string | undefined }
  | undefined

/** A change waiting for the user's yes: what it would do to the files. */
export interface InventoryReview {
  change: InventoryChange
  preview: InventoryPreview | undefined
  applying: boolean
  /** Why the last try to save did not work. */
  error: string | undefined
}

/** How the servers are shown: the groups as a tree, or all servers as one table. */
export type InventoryLayout = 'tree' | 'list'

interface InventoryState {
  layout: InventoryLayout
  setLayout: (layout: InventoryLayout) => void
  sources: string[]
  /** The inventory being shown (project-relative). */
  source: string | undefined
  result: InventoryResult | undefined
  loading: boolean
  /** The window could not even ask (not an Ansible message). */
  failed: boolean
  search: string
  selection: InventorySelection
  form: InventoryForm
  review: InventoryReview | undefined
  /** The result of converting an INI inventory: the new file. */
  converted: { path: string } | { failed: string } | undefined
  /** The last connection test of each host, kept for this session only. */
  tests: Record<string, HostTestResult>
  /** A connection test is running (for which host or group). */
  testing: { pattern: string } | undefined
  /** What the last test said besides the results of hosts. */
  testNote: 'no-match' | 'no-ansible' | 'failed' | { message: string } | undefined

  /** The project the state belongs to; another project starts from nothing. */
  forProject: string | undefined
  /** Called when the view is shown for a project: keeps what was loaded for the same project. */
  begin: (project: string) => void
  /** Looks for the project's inventories and shows the preferred one. */
  init: () => Promise<void>
  choose: (source: string) => Promise<void>
  reload: () => Promise<void>
  /** A file in the project was saved: reload if it belongs to the inventory shown. */
  fileSaved: (path: string) => void
  setSearch: (search: string) => void
  select: (selection: InventorySelection) => void
  openForm: (form: NonNullable<InventoryForm>) => void
  closeForm: () => void
  /** Asks what the change would do and shows it for confirmation. */
  propose: (change: InventoryChange) => Promise<void>
  cancelReview: () => void
  /** Writes the change that is being reviewed. */
  confirm: () => Promise<void>
  convert: () => Promise<void>
  dismissConverted: () => void
  /** Tests a host, a group or `all` with ansible ping. */
  testConnection: (pattern: string) => void
  cancelTest: () => void
  reset: () => void
}

const initial: Pick<
  InventoryState,
  | 'sources'
  | 'source'
  | 'result'
  | 'loading'
  | 'failed'
  | 'search'
  | 'selection'
  | 'form'
  | 'review'
  | 'converted'
  | 'tests'
  | 'testing'
  | 'testNote'
  | 'forProject'
> = {
  sources: [],
  source: undefined,
  result: undefined,
  loading: false,
  failed: false,
  search: '',
  selection: undefined,
  form: undefined,
  review: undefined,
  converted: undefined,
  tests: {},
  testing: undefined,
  testNote: undefined,
  forProject: undefined,
}

/** The folder an inventory's files live in: the inventory itself, or the folder of an inventory file. */
export function inventoryFolder(source: string): string {
  const last = source.split('/').pop() ?? ''
  return last.includes('.') ? source.split('/').slice(0, -1).join('/') : source
}

let requestSerial = 0
let cancelRunningTest: (() => void) | undefined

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
    layout: 'tree',
    setLayout: (layout) => set({ layout }),

    begin(project) {
      if (get().forProject !== project) {
        get().reset()
        set({ forProject: project })
      }
    },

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

    openForm: (form) => set({ form }),
    closeForm: () => set({ form: undefined, review: undefined }),

    async propose(change) {
      const { source } = get()
      if (!source) return
      set({ review: { change, preview: undefined, applying: false, error: undefined } })
      try {
        const preview = await unwrap(window.playwerk.inventory.preview({ source, change }))
        if (get().review?.change !== change) return
        set({
          review: {
            change,
            preview,
            applying: false,
            error: preview.status === 'rejected' ? preview.message : undefined,
          },
        })
      } catch (error) {
        console.error('Could not preview the change', error)
        set({ review: { change, preview: undefined, applying: false, error: 'failed' } })
      }
    },

    cancelReview: () => set({ review: undefined }),

    async confirm() {
      const { source, review } = get()
      if (!source || !review || review.applying) return
      set({ review: { ...review, applying: true, error: undefined } })
      try {
        const applied = await unwrap(
          window.playwerk.inventory.apply({ source, change: review.change }),
        )
        if (applied.status === 'ok') {
          requestSerial++
          set({ result: applied.result, review: undefined, form: undefined, selection: undefined })
          return
        }
        set({ review: { ...review, applying: false, error: applied.message } })
      } catch (error) {
        console.error('Could not change the inventory', error)
        set({ review: { ...review, applying: false, error: 'failed' } })
      }
    },

    async convert() {
      const { source } = get()
      if (!source) return
      try {
        const done = await unwrap(window.playwerk.inventory.convert({ source }))
        if (done.status === 'ok') {
          set({ converted: { path: done.path } })
          await get().init()
        } else set({ converted: { failed: done.message } })
      } catch (error) {
        console.error('Could not convert the inventory', error)
        set({ converted: { failed: 'failed' } })
      }
    },

    dismissConverted: () => set({ converted: undefined }),

    testConnection(pattern) {
      const { source, testing } = get()
      if (!source || testing) return
      set({ testing: { pattern }, testNote: undefined })
      cancelRunningTest = window.playwerk.inventory.testConnection(
        { source, pattern },
        {
          onData: (event) => {
            if (event.type === 'result') {
              set((state) => ({ tests: { ...state.tests, [event.result.host]: event.result } }))
            } else if (event.type === 'done') {
              set({ testing: undefined, testNote: event.matched ? undefined : 'no-match' })
            } else {
              set({
                testing: undefined,
                testNote:
                  event.message === 'ansible-not-found' ? 'no-ansible' : { message: event.message },
              })
            }
          },
          onEnd: () => set({ testing: undefined }),
          onError: (error) => {
            console.error('Connection test failed to run', error)
            set({ testing: undefined, testNote: 'failed' })
          },
        },
      )
    },

    cancelTest() {
      cancelRunningTest?.()
      cancelRunningTest = undefined
      set({ testing: undefined })
    },

    setSearch: (search) => set({ search }),
    select: (selection) => set({ selection }),
    reset: () => {
      cancelRunningTest?.()
      cancelRunningTest = undefined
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
