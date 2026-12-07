import { create } from 'zustand'
import type { CommitFile, CommitInfo, FileDiff } from '@shared/git'
import type { RunRecord } from '@shared/history'
import { unwrap } from '@renderer/lib/ipc'
import { failureOf, type CommitFailure } from './git-store'

interface Details {
  files: CommitFile[]
  additions: number
  deletions: number
}

interface HistoryState {
  commits: CommitInfo[]
  hasMore: boolean
  hasUpstream: boolean
  loading: boolean
  /** When the list was read: "3 hours ago" is counted from here. */
  loadedAt: number
  text: string
  author: string
  selected: string | undefined
  details: Details | undefined
  file: string | undefined
  diff: FileDiff | undefined
  /** Runs and checks that were made with the selected commit as the project's state. */
  runs: RunRecord[]
  /** The last revert failed: the reason in words. */
  revertError: CommitFailure | undefined
  clearRevertError: () => void
  setFilter: (filter: { text?: string; author?: string }) => Promise<void>
  load: () => Promise<void>
  loadMore: () => Promise<void>
  select: (sha: string | undefined) => Promise<void>
  selectFile: (path: string) => Promise<void>
  revert: (sha: string) => Promise<boolean>
  reset: () => void
}

const empty = {
  loadedAt: 0,
  commits: [],
  hasMore: false,
  hasUpstream: false,
  loading: false,
  selected: undefined,
  details: undefined,
  file: undefined,
  diff: undefined,
  runs: [],
  revertError: undefined,
}

export const useGitHistoryStore = create<HistoryState>()((set, get) => {
  /** A newer request makes an older answer obsolete (typing in the filter, quick scrolling). */
  let serial = 0

  const page = async (skip: number) => {
    const { text, author } = get()
    return unwrap(
      window.playwerk.git.log({
        skip,
        ...(text.trim() ? { text: text.trim() } : {}),
        ...(author.trim() ? { author: author.trim() } : {}),
      }),
    )
  }

  return {
    ...empty,
    text: '',
    author: '',
    async setFilter(filter) {
      set({ text: filter.text ?? get().text, author: filter.author ?? get().author })
      await get().load()
    },
    async load() {
      const mine = ++serial
      set({ loading: true })
      try {
        const answer = await page(0)
        if (mine !== serial) return
        if (answer.status !== 'ok') return set({ ...empty })
        const keep = get().selected
        set({
          commits: answer.commits,
          hasMore: answer.hasMore,
          hasUpstream: answer.hasUpstream,
          loading: false,
          loadedAt: Date.now(),
        })
        // The selection stays while its commit is still listed.
        if (keep !== undefined && answer.commits.some((commit) => commit.sha === keep)) return
        await get().select(answer.commits[0]?.sha)
      } catch {
        if (mine === serial) set({ loading: false })
      }
    },
    async loadMore() {
      const state = get()
      if (state.loading || !state.hasMore) return
      const mine = ++serial
      set({ loading: true })
      try {
        const answer = await page(state.commits.length)
        if (mine !== serial) return
        if (answer.status !== 'ok') return set({ loading: false })
        set((current) => ({
          commits: [...current.commits, ...answer.commits],
          hasMore: answer.hasMore,
          loading: false,
        }))
      } catch {
        if (mine === serial) set({ loading: false })
      }
    },
    async select(sha) {
      set({ selected: sha, details: undefined, file: undefined, diff: undefined, runs: [] })
      if (sha === undefined) return
      try {
        const answer = await unwrap(window.playwerk.git.commitFiles({ sha }))
        if (get().selected !== sha || answer.status !== 'ok') return
        set({ details: answer })
        const first = answer.files[0]?.path
        if (first) await get().selectFile(first)
        const runs = await unwrap(window.playwerk.history.list({}))
        if (get().selected === sha) {
          set({
            runs: runs.runs.filter(
              (run) =>
                run.gitCommit && (sha.startsWith(run.gitCommit) || run.gitCommit.startsWith(sha)),
            ),
          })
        }
      } catch {
        // the details stay empty
      }
    },
    async selectFile(path) {
      const sha = get().selected
      if (sha === undefined) return
      set({ file: path, diff: undefined })
      try {
        const answer = await unwrap(window.playwerk.git.commitDiff({ sha, path }))
        if (get().selected === sha && get().file === path && answer.status === 'ok') {
          set({ diff: answer.diff })
        }
      } catch {
        // no diff
      }
    },
    clearRevertError: () => set({ revertError: undefined }),
    async revert(sha) {
      set({ revertError: undefined })
      try {
        await unwrap(window.playwerk.git.revert({ sha }))
        await get().load()
        return true
      } catch (error) {
        set({ revertError: failureOf(error) })
        return false
      }
    },
    reset: () => set({ ...empty, text: '', author: '' }),
  }
})
