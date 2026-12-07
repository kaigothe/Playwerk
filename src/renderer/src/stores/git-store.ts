import { create } from 'zustand'
import type { FileDiff, GitChange, GitOverview } from '@shared/git'
import { unwrap } from '@renderer/lib/ipc'
import type { DiffMode } from '@renderer/components/git/diff-view'

export type GitTab = 'changes' | 'history'

const MODE_KEY = 'playwerk.git.diffMode'
const readMode = (): DiffMode => {
  try {
    return localStorage.getItem(MODE_KEY) === 'split' ? 'split' : 'unified'
  } catch {
    return 'unified'
  }
}

/** What the Git view knows: whether there is a repository, its changes, remotes and branches. */
interface GitState {
  tab: GitTab
  setTab: (tab: GitTab) => void
  /** `unknown` until the first answer. */
  repo: 'unknown' | 'ok' | 'no-repo' | 'no-git'
  changes: GitChange[]
  overview: GitOverview | undefined
  failed: boolean
  /** The file whose diff is shown. */
  selected: string | undefined
  diff: FileDiff | undefined
  diffMode: DiffMode
  /** Files taken out of the next commit; everything else is ticked, new files too. */
  unchecked: Record<string, true>
  setDiffMode: (mode: DiffMode) => void
  select: (path: string | undefined) => Promise<void>
  toggle: (path: string) => void
  toggleAll: () => void
  /** Takes back the changes of these files (new ones go to the trash). */
  discard: (paths: string[]) => Promise<void>
  load: () => Promise<void>
  reset: () => void
}

const none = {
  repo: 'unknown' as const,
  changes: [],
  overview: undefined,
  failed: false,
  selected: undefined,
  diff: undefined,
  unchecked: {},
}

export const useGitStore = create<GitState>()((set, get) => {
  const loadDiff = async (path: string | undefined): Promise<void> => {
    if (path === undefined) return set({ diff: undefined })
    try {
      const answer = await unwrap(window.playwerk.git.diff({ path }))
      // The selection may have moved on while Git was answering.
      if (get().selected === path) set({ diff: answer.status === 'ok' ? answer.diff : undefined })
    } catch {
      if (get().selected === path) set({ diff: undefined })
    }
  }

  return {
    tab: 'changes',
    setTab: (tab) => set({ tab }),
    ...none,
    diffMode: readMode(),
    setDiffMode(diffMode) {
      try {
        localStorage.setItem(MODE_KEY, diffMode)
      } catch {
        // not remembered
      }
      set({ diffMode })
    },
    async select(path) {
      set({ selected: path, diff: undefined })
      await loadDiff(path)
    },
    toggle(path) {
      set((state) => {
        const { [path]: was, ...rest } = state.unchecked
        return { unchecked: was ? rest : { ...rest, [path]: true as const } }
      })
    },
    toggleAll() {
      set((state) => {
        const allChecked = state.changes.every((change) => !state.unchecked[change.path])
        return {
          unchecked: allChecked
            ? Object.fromEntries(state.changes.map((change) => [change.path, true as const]))
            : {},
        }
      })
    },
    async discard(paths) {
      await unwrap(window.playwerk.git.discard({ paths }))
      await get().load()
    },
    async load() {
      try {
        const changes = await unwrap(window.playwerk.git.changes())
        if (changes.status !== 'ok') {
          set({ ...none, repo: changes.status })
          return
        }
        const overview = await unwrap(window.playwerk.git.overview())
        const known = new Set(changes.changes.map((change) => change.path))
        const state = get()
        // The choice survives an update; files that are gone leave it, and the selection moves on.
        const selected =
          state.selected !== undefined && known.has(state.selected)
            ? state.selected
            : changes.changes[0]?.path
        set({
          repo: 'ok',
          changes: changes.changes,
          overview: overview.status === 'ok' ? overview : undefined,
          failed: false,
          unchecked: Object.fromEntries(
            Object.keys(state.unchecked)
              .filter((path) => known.has(path))
              .map((path) => [path, true as const]),
          ),
          selected,
        })
        await loadDiff(selected)
      } catch {
        set({ failed: true })
      }
    },
    reset: () => set(none),
  }
})
