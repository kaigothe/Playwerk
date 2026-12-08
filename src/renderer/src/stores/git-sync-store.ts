import { create } from 'zustand'
import type { GitProgress } from '@shared/git-write'
import type { IpcError } from '@shared/ipc/contract'
import { useExplorerStore } from './explorer-store'
import { failureOf, useGitStore, type CommitFailure } from './git-store'

export type SyncKind = 'fetch' | 'pull' | 'push'

interface SyncState {
  /** What runs now and how far it is. */
  running: { kind: SyncKind; progress?: GitProgress } | undefined
  failure: { kind: SyncKind; error: CommitFailure } | undefined
  /** A pull found open changes and waits for the answer: park them or cancel. */
  askPark: boolean
  /** When the remote was last fetched (also by a pull); only in memory. */
  lastFetch: number | undefined
  /** Starts fetch, pull or push; a second call while one runs is ignored. `silent` shows no error. */
  run: (kind: SyncKind, options?: { park?: boolean; silent?: boolean }) => Promise<void>
  cancel: () => void
  dismiss: () => void
  reset: () => void
}

let cancelRunning: (() => void) | undefined

export const useGitSyncStore = create<SyncState>()((set, get) => ({
  running: undefined,
  failure: undefined,
  askPark: false,
  lastFetch: undefined,
  run(kind, options = {}) {
    if (get().running) return Promise.resolve()
    set({ running: { kind }, failure: undefined, askPark: false })
    return new Promise<void>((resolve) => {
      let failed: IpcError | undefined
      const finish = async () => {
        cancelRunning = undefined
        set({ running: undefined })
        if (failed) {
          if (failed.message.startsWith('dirty:')) set({ askPark: true })
          else if (!options.silent)
            set({ failure: { kind, error: failureOf(new Error(failed.message)) } })
        } else if (kind !== 'push') set({ lastFetch: Date.now() })
        await Promise.all([useExplorerStore.getState().refresh(), useGitStore.getState().load()])
        resolve()
      }
      let done = false
      const handlers = {
        onData: (event: { progress: GitProgress }) =>
          set({ running: { kind, progress: event.progress } }),
        // An error ends the stream; an `end` may or may not follow it, the first one counts.
        onError: (error: IpcError) => {
          failed = error
          if (!done) {
            done = true
            void finish()
          }
        },
        onEnd: () => {
          if (!done) {
            done = true
            void finish()
          }
        },
      }
      const git = window.playwerk.git
      cancelRunning =
        kind === 'fetch'
          ? git.fetch(undefined, handlers)
          : kind === 'push'
            ? git.push(undefined, handlers)
            : git.pull({ park: options.park === true }, handlers)
    })
  },
  cancel: () => cancelRunning?.(),
  dismiss: () => set({ failure: undefined, askPark: false }),
  reset: () =>
    set({ running: undefined, failure: undefined, askPark: false, lastFetch: undefined }),
}))
