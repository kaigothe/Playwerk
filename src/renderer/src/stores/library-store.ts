import { create } from 'zustand'
import type { VariableInfo } from '@shared/project-model/query'
import type { LibraryResult, SetDescriptionResult } from '@shared/var-library'
import { unwrap } from '@renderer/lib/ipc'

export type LibraryFilter = 'all' | 'role' | 'inventory' | 'undocumented' | 'uncertain'

interface LibraryState {
  library: LibraryResult | undefined
  loading: boolean
  failed: boolean
  search: string
  filter: LibraryFilter
  selected: string | undefined
  /** Definitions and uses of the selected variable. */
  info: VariableInfo | undefined
  saving: boolean
  /** The last write: where it went, or why it did not. */
  saved: SetDescriptionResult | undefined

  load: () => Promise<void>
  select: (name: string | undefined) => Promise<void>
  setSearch: (search: string) => void
  setFilter: (filter: LibraryFilter) => void
  save: (
    name: string,
    value: { description: string; type: string; example: string },
  ) => Promise<SetDescriptionResult | undefined>
}

let serial = 0

export const useLibraryStore = create<LibraryState>()((set, get) => ({
  library: undefined,
  loading: false,
  failed: false,
  search: '',
  filter: 'all',
  selected: undefined,
  info: undefined,
  saving: false,
  saved: undefined,

  async load() {
    set({ loading: true, failed: false })
    try {
      const library = await unwrap(window.playwerk.library.list())
      set({ library, loading: false })
    } catch (error) {
      console.error('Could not load the variable library', error)
      set({ loading: false, failed: true })
    }
  },

  async select(name) {
    const mine = ++serial
    set({ selected: name, info: undefined, saved: undefined })
    if (name === undefined) return
    try {
      const info = await unwrap(window.playwerk.model.lookup({ name }))
      if (mine === serial) set({ info })
    } catch (error) {
      console.error('Could not look up the variable', error)
    }
  },

  setSearch: (search) => set({ search }),
  setFilter: (filter) => set({ filter }),

  async save(name, value) {
    set({ saving: true, saved: undefined })
    try {
      const saved = await unwrap(
        window.playwerk.library.setDescription({
          name,
          description: value.description,
          type: value.type,
          example: value.example,
        }),
      )
      set({ saving: false, saved })
      if (saved.status === 'ok') await get().load()
      return saved
    } catch (error) {
      console.error('Could not write the description', error)
      set({ saving: false, saved: { status: 'invalid', message: 'write-failed' } })
      return undefined
    }
  },
}))

/** The entries the search and the filter let through. */
export function visibleEntries(
  library: LibraryResult | undefined,
  search: string,
  filter: LibraryFilter,
) {
  const term = search.trim().toLowerCase()
  return (library?.entries ?? []).filter((entry) => {
    if (
      term !== '' &&
      !entry.name.toLowerCase().includes(term) &&
      !entry.description.toLowerCase().includes(term)
    )
      return false
    switch (filter) {
      case 'role':
        return entry.kind === 'role'
      case 'inventory':
        return entry.kind === 'inventory'
      case 'undocumented':
        return !entry.documented
      case 'uncertain':
        return entry.uncertain
      default:
        return true
    }
  })
}
