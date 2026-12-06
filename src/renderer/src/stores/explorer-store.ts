import { create } from 'zustand'
import type { IpcErrorCode } from '@shared/ipc/contract'
import type { DirectoryListing, GitStatus } from '@shared/workspace'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import { useEditorStore } from './editor-store'

interface ExplorerState {
  /** Folder → its entries, for the folders that were opened. The key of the project is ''. */
  listings: Record<string, DirectoryListing>
  /** Folders that are open in the tree. */
  expanded: Record<string, true>
  git: GitStatus | undefined
  selected: string | undefined
  error: IpcErrorCode | undefined

  /** Forget everything; a different project was opened. */
  reset: () => void
  /** Reads the top level and the Git status. */
  open: () => Promise<void>
  /** Reads everything that is shown again: open folders and Git. */
  refresh: () => Promise<void>
  toggle: (dir: string) => Promise<void>
  /** Reads a folder ahead of time (the pointer is over it), so opening it shows the entries at once. */
  prefetch: (dir: string) => void
  select: (path: string | undefined) => void
  clearError: () => void

  /** The file actions return true when they worked; on failure `error` says why. */
  create: (path: string, kind: 'file' | 'directory') => Promise<boolean>
  rename: (from: string, to: string) => Promise<boolean>
  trash: (path: string) => Promise<boolean>
  reveal: (path: string) => Promise<void>
}

function codeOf(error: unknown): IpcErrorCode {
  if (error instanceof IpcCallError) return error.code
  console.error('Explorer call failed', error)
  return 'internal'
}

/** Folders being read ahead of time. */
const prefetching = new Set<string>()

export const useExplorerStore = create<ExplorerState>()((set, get) => {
  /** Reads one folder; a folder that has vanished is dropped from the tree. */
  const loadDir = async (dir: string): Promise<void> => {
    try {
      const listing = await unwrap(window.playwerk.workspace.list({ dir }))
      set((state) => ({ listings: { ...state.listings, [dir]: listing } }))
    } catch (error) {
      if (error instanceof IpcCallError && error.code === 'not-found' && dir !== '') {
        set((state) => {
          const { [dir]: _listing, ...listings } = state.listings
          const { [dir]: _open, ...expanded } = state.expanded
          return { listings, expanded }
        })
        return
      }
      set({ error: codeOf(error) })
    }
  }

  const loadGit = async (): Promise<void> => {
    try {
      set({ git: await unwrap(window.playwerk.git.status()) })
    } catch (error) {
      // Git is a bonus: failing to read it leaves the tree as it is.
      console.error('Could not read the Git status', error)
    }
  }

  /** Runs a file action, then reads again what may have changed. */
  const act = async (action: () => Promise<unknown>): Promise<boolean> => {
    try {
      await action()
    } catch (error) {
      set({ error: codeOf(error) })
      return false
    }
    set({ error: undefined })
    await get().refresh()
    return true
  }

  return {
    listings: {},
    expanded: {},
    git: undefined,
    selected: undefined,
    error: undefined,

    reset: () =>
      set({ listings: {}, expanded: {}, git: undefined, selected: undefined, error: undefined }),

    async open() {
      await Promise.all([loadDir(''), loadGit()])
    },

    async refresh() {
      const open = Object.keys(get().expanded)
      await Promise.all([loadDir(''), ...open.map(loadDir), loadGit()])
    },

    async toggle(dir) {
      if (get().expanded[dir]) {
        set((state) => {
          const { [dir]: _closed, ...expanded } = state.expanded
          return { expanded }
        })
        return
      }
      // A folder that was never read is read first and opened afterwards, so the tree does
      // not show a loading line that is replaced a moment later (or by nothing, for an empty folder).
      if (get().listings[dir]) {
        set((state) => ({ expanded: { ...state.expanded, [dir]: true } }))
        await loadDir(dir)
        return
      }
      await loadDir(dir)
      if (get().listings[dir]) set((state) => ({ expanded: { ...state.expanded, [dir]: true } }))
    },

    prefetch(dir) {
      if (get().listings[dir] || prefetching.has(dir)) return
      prefetching.add(dir)
      void loadDir(dir).finally(() => prefetching.delete(dir))
    },

    select: (path) => set({ selected: path }),
    clearError: () => set({ error: undefined }),

    create: (path, kind) => act(() => unwrap(window.playwerk.workspace.create({ path, kind }))),
    rename: (from, to) =>
      act(async () => {
        await unwrap(window.playwerk.workspace.rename({ from, to }))
        // Open tabs of the file (or of files in a renamed folder) follow it.
        useEditorStore.getState().renamePath(from, to)
        if (get().selected === from) set({ selected: to })
      }),
    trash: (path) =>
      act(async () => {
        await unwrap(window.playwerk.workspace.trash({ path }))
        if (get().selected === path) set({ selected: undefined })
      }),
    async reveal(path) {
      try {
        await unwrap(window.playwerk.workspace.reveal({ path }))
      } catch (error) {
        set({ error: codeOf(error) })
      }
    },
  }
})
