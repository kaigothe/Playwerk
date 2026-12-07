import { create } from 'zustand'
import { rememberRecent, readRecent } from './recent'
import type { PaletteItem } from './registry'

interface PaletteState {
  open: boolean
  query: string
  recent: string[]
  setOpen: (open: boolean) => void
  toggle: () => void
  setQuery: (query: string) => void
  /** Runs an entry, remembers it as used last, and closes the palette. */
  run: (item: PaletteItem) => void
}

export const usePaletteStore = create<PaletteState>()((set, get) => ({
  open: false,
  query: '',
  recent: readRecent(),

  // Each time it opens it starts empty, with the used-last list from the file.
  setOpen: (open) => set({ open, query: '', ...(open && { recent: readRecent() }) }),
  toggle: () => get().setOpen(!get().open),
  setQuery: (query) => set({ query }),

  run(item) {
    set({ open: false, query: '', recent: rememberRecent(item.id) })
    // After the palette has closed: an entry may open a dialog or take the focus.
    void Promise.resolve().then(() => item.run())
  },
}))
