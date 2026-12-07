import { create } from 'zustand'
import type { ModuleDetail, ModuleEntry } from '@shared/modules'
import { unwrap } from '@renderer/lib/ipc'

/** Modules everybody reaches for: the palette shows them without waiting for the module index. */
export const QUICK_MODULES = [
  'ansible.builtin.copy',
  'ansible.builtin.template',
  'ansible.builtin.file',
  'ansible.builtin.lineinfile',
  'ansible.builtin.apt',
  'ansible.builtin.package',
  'ansible.builtin.service',
  'ansible.builtin.user',
  'ansible.builtin.command',
  'ansible.builtin.shell',
  'ansible.builtin.git',
  'ansible.builtin.debug',
] as const

export type DocState = ModuleDetail | 'loading' | 'missing'

interface BuilderState {
  selectedId: string | undefined
  select: (id: string | undefined) => void
  /** Documentation of the modules that were asked for, by the name used in the file or the palette. */
  docs: Record<string, DocState>
  loadDoc: (name: string) => Promise<ModuleDetail | undefined>
  query: string
  hits: ModuleEntry[]
  searching: boolean
  setQuery: (query: string) => void
  search: () => Promise<void>
  /** What the last operation said when it could not be done. */
  message: string | undefined
  setMessage: (message: string | undefined) => void
}

let searchSerial = 0

export const useBuilderStore = create<BuilderState>()((set, get) => ({
  selectedId: undefined,
  select: (selectedId) => set({ selectedId }),
  docs: {},

  async loadDoc(name) {
    const known = get().docs[name]
    if (known && known !== 'loading') return known === 'missing' ? undefined : known
    if (known === 'loading') return undefined
    set((state) => ({ docs: { ...state.docs, [name]: 'loading' } }))
    try {
      const reply = await unwrap(window.playwerk.modules.detail({ name, type: 'module' }))
      const doc = reply.status === 'ok' ? reply.detail : undefined
      set((state) => ({ docs: { ...state.docs, [name]: doc ?? 'missing' } }))
      return doc
    } catch {
      set((state) => ({ docs: { ...state.docs, [name]: 'missing' } }))
      return undefined
    }
  },

  query: '',
  hits: [],
  searching: false,
  setQuery: (query) => set({ query }),

  async search() {
    const serial = ++searchSerial
    const query = get().query.trim()
    if (query === '') {
      set({ hits: [], searching: false })
      return
    }
    set({ searching: true })
    try {
      const reply = await unwrap(
        window.playwerk.modules.search({ query, type: 'module', limit: 30 }),
      )
      if (serial === searchSerial) set({ hits: reply.hits, searching: false })
    } catch {
      if (serial === searchSerial) set({ hits: [], searching: false })
    }
  },

  message: undefined,
  setMessage: (message) => set({ message }),
}))
