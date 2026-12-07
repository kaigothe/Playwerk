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
  /** What "copy" or "cut" took; "paste" puts it into a folder. */
  clipboard: { path: string; mode: 'copy' | 'cut' } | undefined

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
  /** Takes a file or folder for pasting; a cut one moves, a copied one is copied. */
  setClipboard: (path: string, mode: 'copy' | 'cut') => void
  /** Puts the clipboard into a folder; returns true when it worked. */
  paste: (dir: string) => Promise<boolean>
  /** Creates a role (folders and starter files) in a folder named `roles`. */
  createRole: (dir: string, name: string) => Promise<boolean>
}

const join = (dir: string, leaf: string) => (dir === '' ? leaf : `${dir}/${leaf}`)
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/')

/** `site.yml` → `site copy.yml`, `site copy 2.yml`, …: the first name that is not taken. */
export function freeCopyName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name
  const dot = name.lastIndexOf('.')
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let n = 1; ; n++) {
    const candidate = `${stem} copy${n === 1 ? '' : ` ${n}`}${extension}`
    if (!taken.has(candidate)) return candidate
  }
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

  /** Shows what is in a folder: opens it in the tree (the project itself is always open). */
  const openFolder = (dir: string): void => {
    if (dir !== '') set((state) => ({ expanded: { ...state.expanded, [dir]: true as const } }))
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
    clipboard: undefined,

    reset: () =>
      set({
        listings: {},
        expanded: {},
        git: undefined,
        selected: undefined,
        error: undefined,
        clipboard: undefined,
      }),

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

    async create(path, kind) {
      const done = await act(() => unwrap(window.playwerk.workspace.create({ path, kind })))
      if (done) openFolder(parentOf(path))
      return done
    },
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
    setClipboard: (path, mode) => set({ clipboard: { path, mode } }),

    async paste(dir) {
      const clip = get().clipboard
      if (!clip) return false
      const name = clip.path.split('/').pop() ?? ''
      // A folder cannot go into itself.
      if (dir === clip.path || dir.startsWith(`${clip.path}/`)) {
        set({ error: 'invalid-input' })
        return false
      }
      let target: string
      if (clip.mode === 'cut') {
        // Cut and pasted into the folder it is in: nothing to do.
        if (parentOf(clip.path) === dir) {
          set({ clipboard: undefined })
          return true
        }
        target = join(dir, name)
      } else {
        await loadDir(dir)
        const taken = new Set(get().listings[dir]?.entries.map((entry) => entry.name))
        target = join(dir, freeCopyName(name, taken))
      }
      const done =
        clip.mode === 'cut'
          ? await get().rename(clip.path, target)
          : await act(() => unwrap(window.playwerk.workspace.copy({ from: clip.path, to: target })))
      if (!done) return false
      set((state) => ({
        clipboard: clip.mode === 'cut' ? undefined : state.clipboard,
        selected: target,
        ...(dir !== '' && { expanded: { ...state.expanded, [dir]: true as const } }),
      }))
      return true
    },

    async createRole(dir, name) {
      const done = await act(() => unwrap(window.playwerk.workspace.createRole({ dir, name })))
      if (done) {
        openFolder(dir)
        set({ selected: join(dir, name) })
      }
      return done
    },

    async reveal(path) {
      try {
        await unwrap(window.playwerk.workspace.reveal({ path }))
      } catch (error) {
        set({ error: codeOf(error) })
      }
    },
  }
})
