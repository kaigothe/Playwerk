import { create } from 'zustand'
import type { GitChange, GitOverview, GitRead } from '@shared/git'
import { unwrap } from '@renderer/lib/ipc'

export type GitTab = 'changes' | 'history'

/** What the Git view knows: whether there is a repository, its changes, remotes and branches. */
interface GitState {
  tab: GitTab
  setTab: (tab: GitTab) => void
  /** `unknown` until the first answer. */
  repo: 'unknown' | 'ok' | 'no-repo' | 'no-git'
  changes: GitChange[]
  overview: GitOverview | undefined
  failed: boolean
  load: () => Promise<void>
  reset: () => void
}

const none = { repo: 'unknown' as const, changes: [], overview: undefined, failed: false }

function stateOf(answer: GitRead<object>): 'ok' | 'no-repo' | 'no-git' {
  return answer.status
}

export const useGitStore = create<GitState>()((set) => ({
  tab: 'changes',
  setTab: (tab) => set({ tab }),
  ...none,
  async load() {
    try {
      const changes = await unwrap(window.playwerk.git.changes())
      if (changes.status !== 'ok') {
        set({ ...none, repo: stateOf(changes) })
        return
      }
      const overview = await unwrap(window.playwerk.git.overview())
      set({
        repo: 'ok',
        changes: changes.changes,
        overview: overview.status === 'ok' ? overview : undefined,
        failed: false,
      })
    } catch {
      set({ failed: true })
    }
  },
  reset: () => set(none),
}))
