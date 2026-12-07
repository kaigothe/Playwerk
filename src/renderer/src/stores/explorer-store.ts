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
  /** The entry last chosen (the one the toolbar and the editor follow). */
  selected: string | undefined
  /** Everything that is chosen, with Shift or Cmd/Ctrl held; holds `selected` when set by `select`. */
  selection: string[]
  /** Where a range with Shift starts. */
  anchor: string | undefined
  error: IpcErrorCode | undefined
  /** What "copy" or "cut" took; "paste" puts it into a folder. */
  clipboard: { paths: string[]; mode: 'copy' | 'cut' } | undefined
  /** What is being dragged (the entries of this tree), until it is dropped or the drag ends. */
  dragging: string[]
  /** The folder the pointer is over while dragging ('' is the project), if it accepts the drop. */
  dropTarget: string | undefined

  /** Forget everything; a different project was opened. */
  reset: () => void
  /** Reads the top level and the Git status. */
  open: () => Promise<void>
  /** Reads everything that is shown again: open folders and Git. */
  refresh: () => Promise<void>
  toggle: (dir: string) => Promise<void>
  /** Reads a folder ahead of time (the pointer is over it), so opening it shows the entries at once. */
  prefetch: (dir: string) => void
  /** Chooses an entry: alone, as a range from the anchor (Shift), or added or removed (Cmd/Ctrl). */
  select: (path: string | undefined, mode?: 'single' | 'range' | 'toggle') => void
  /** Moves or copies entries into a folder (drag and drop, paste); true when all of them worked. */
  transfer: (paths: string[], dir: string, mode: 'move' | 'copy') => Promise<boolean>
  startDrag: (paths: string[]) => void
  endDrag: () => void
  /** The pointer is over a folder ('' for the project) while dragging; undefined when it leaves. */
  setDropTarget: (dir: string | undefined) => void
  clearError: () => void

  /** The file actions return true when they worked; on failure `error` says why. */
  create: (path: string, kind: 'file' | 'directory') => Promise<boolean>
  rename: (from: string, to: string) => Promise<boolean>
  trash: (path: string) => Promise<boolean>
  trashMany: (paths: string[]) => Promise<boolean>
  reveal: (path: string) => Promise<void>
  /** Takes files or folders for pasting; cut ones move, copied ones are copied. */
  setClipboard: (paths: string[], mode: 'copy' | 'cut') => void
  /** Puts the clipboard into a folder; returns true when it worked. */
  paste: (dir: string) => Promise<boolean>
  /** Creates a role (folders and starter files) in a folder named `roles`. */
  createRole: (dir: string, name: string) => Promise<boolean>
}

const join = (dir: string, leaf: string) => (dir === '' ? leaf : `${dir}/${leaf}`)
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/')

/** Without the entries that lie inside another one of the list: moving a folder moves what is in it. */
export function topLevel(paths: readonly string[]): string[] {
  const unique = [...new Set(paths)]
  return unique.filter((path) => !unique.some((other) => path.startsWith(`${other}/`)))
}

/** What is chosen: the selection when it holds the chosen entry, else just that entry. */
export function chosenPaths(state: {
  selected: string | undefined
  selection: readonly string[]
}): string[] {
  if (state.selected === undefined) return []
  return state.selection.includes(state.selected) ? [...state.selection] : [state.selected]
}

/** Can these entries go into `dir`? Not into themselves, and not when they are all there already (a move). */
export function canDropInto(paths: readonly string[], dir: string, mode: 'move' | 'copy'): boolean {
  const items = topLevel(paths)
  if (items.length === 0) return false
  if (items.some((path) => dir === path || dir.startsWith(`${path}/`))) return false
  return mode === 'copy' || items.some((path) => parentOf(path) !== dir)
}

/** The entries in the order the tree shows them: open folders are followed into. */
function visibleOrder(state: Pick<ExplorerState, 'listings' | 'expanded'>): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of state.listings[dir]?.entries ?? []) {
      out.push(entry.path)
      if (entry.isDirectory && state.expanded[entry.path]) walk(entry.path)
    }
  }
  walk('')
  return out
}

/** How long a folder must be hovered while dragging before it opens. */
const SPRING_LOAD_MS = 700
let springTimer: ReturnType<typeof setTimeout> | undefined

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
    selection: [],
    anchor: undefined,
    error: undefined,
    clipboard: undefined,
    dragging: [],
    dropTarget: undefined,

    reset: () =>
      set({
        listings: {},
        expanded: {},
        git: undefined,
        selected: undefined,
        selection: [],
        anchor: undefined,
        error: undefined,
        clipboard: undefined,
        dragging: [],
        dropTarget: undefined,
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

    select(path, mode = 'single') {
      if (path === undefined) {
        set({ selected: undefined, selection: [], anchor: undefined })
        return
      }
      const state = get()
      if (mode === 'range' && state.anchor !== undefined) {
        const order = visibleOrder(state)
        const from = order.indexOf(state.anchor)
        const to = order.indexOf(path)
        if (from !== -1 && to !== -1) {
          const [start, end] = from < to ? [from, to] : [to, from]
          set({ selected: path, selection: order.slice(start, end + 1) })
          return
        }
      }
      if (mode === 'toggle') {
        const current = chosenPaths(state)
        const next = current.includes(path)
          ? current.filter((other) => other !== path)
          : [...current, path]
        set({ selected: next.includes(path) ? path : next.at(-1), selection: next, anchor: path })
        return
      }
      set({ selected: path, selection: [path], anchor: path })
    },

    startDrag: (paths) => set({ dragging: paths, dropTarget: undefined }),
    endDrag() {
      clearTimeout(springTimer)
      set({ dragging: [], dropTarget: undefined })
    },
    setDropTarget(dir) {
      if (get().dropTarget === dir) return
      clearTimeout(springTimer)
      set({ dropTarget: dir })
      // A closed folder opens when the pointer stays on it, so the way into it can be followed.
      if (dir !== undefined && dir !== '' && !get().expanded[dir]) {
        springTimer = setTimeout(() => {
          if (get().dropTarget === dir) void get().toggle(dir)
        }, SPRING_LOAD_MS)
      }
    },

    async transfer(paths, dir, mode) {
      const items = topLevel(paths)
      if (!canDropInto(items, dir, mode)) {
        // Into itself is a mistake worth saying; "already there" is not.
        if (items.some((path) => dir === path || dir.startsWith(`${path}/`)))
          set({ error: 'invalid-input' })
        return items.length > 0 && !items.some((path) => dir === path || dir.startsWith(`${path}/`))
      }
      if (mode === 'copy') await loadDir(dir)
      const taken = new Set(get().listings[dir]?.entries.map((entry) => entry.name))
      const done: string[] = []
      let failure: IpcErrorCode | undefined
      for (const path of items) {
        const name = path.split('/').pop() ?? ''
        try {
          if (mode === 'move') {
            if (parentOf(path) === dir) continue
            const target = join(dir, name)
            await unwrap(window.playwerk.workspace.rename({ from: path, to: target }))
            // Open tabs of the file (or of files in a moved folder) follow it.
            useEditorStore.getState().renamePath(path, target)
            done.push(target)
          } else {
            const free = freeCopyName(name, taken)
            taken.add(free)
            const target = join(dir, free)
            await unwrap(window.playwerk.workspace.copy({ from: path, to: target }))
            done.push(target)
          }
        } catch (error) {
          failure ??= codeOf(error)
        }
      }
      openFolder(dir)
      set({
        error: failure,
        ...(done.length > 0 && { selected: done.at(-1), selection: done, anchor: done[0] }),
      })
      await get().refresh()
      return failure === undefined
    },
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
        if (get().selected === from) set({ selected: to, selection: [to], anchor: to })
      }),
    trash: (path) => get().trashMany([path]),
    async trashMany(paths) {
      const done = await act(async () => {
        for (const path of topLevel(paths)) await unwrap(window.playwerk.workspace.trash({ path }))
      })
      // What was chosen may be gone now; the tree has been read again by then.
      if (done) set({ selected: undefined, selection: [], anchor: undefined })
      return done
    },
    setClipboard: (paths, mode) => set({ clipboard: { paths: topLevel(paths), mode } }),

    async paste(dir) {
      const clip = get().clipboard
      if (!clip) return false
      const ok = await get().transfer(clip.paths, dir, clip.mode === 'cut' ? 'move' : 'copy')
      // A cut is used up when it was pasted; a copy can be pasted again.
      if (ok && clip.mode === 'cut') set({ clipboard: undefined })
      return ok
    },

    async createRole(dir, name) {
      const done = await act(() => unwrap(window.playwerk.workspace.createRole({ dir, name })))
      if (done) {
        openFolder(dir)
        set({ selected: join(dir, name), selection: [join(dir, name)] })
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
