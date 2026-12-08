import { create } from 'zustand'
import type { CommitInfo, FileDiff, GitChange, GitOverview, VaultDiffResult } from '@shared/git'
import type { SecretFinding } from '@shared/secrets/scan'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import type { DiffMode } from '@renderer/components/git/diff-view'

export interface CommitFailure {
  code: string
  message: string
}

/** The reason and the words of a failed Git call (`no-identity: Please tell me who you are`). */
export function failureOf(error: unknown): CommitFailure {
  const text = error instanceof Error ? error.message : String(error)
  const match = /^(no-auth|unreachable|rejected|locked|hook|no-identity|unknown): ([\s\S]*)$/.exec(
    text,
  )
  return match
    ? { code: match[1]!, message: match[2]! }
    : { code: error instanceof IpcCallError ? error.code : 'unknown', message: text }
}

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
  /** The diff with encrypted values hidden, when the file has any; `plain` or undefined otherwise. */
  vaultDiff: VaultDiffResult | undefined
  /** The values of that diff are shown; only for the file on screen, never remembered. */
  revealValues: boolean
  setRevealValues: (on: boolean) => Promise<void>
  /** Reads the vault diff of the selected file again (after an unlock). */
  reloadVaultDiff: () => Promise<void>
  diffMode: DiffMode
  /** Files taken out of the next commit; everything else is ticked, new files too. */
  unchecked: Record<string, true>
  /** The last commit and whether the branch has an upstream. */
  head: { commit: CommitInfo | undefined; hasUpstream: boolean } | undefined
  /** What the secret scanner found in the ticked files; undefined while it has not answered. */
  findings: SecretFinding[] | undefined
  /** A commit was just made: offers to take it back. */
  committed: { sha: string; subject: string } | undefined
  /** The paths of the ticked files; a rename brings its old path. */
  checkedPaths: () => string[]
  /** The branches that have changes parked on them. */
  parked: string[]
  /** Branch actions; each answers undefined on success or the reason and Git's words. */
  switchBranch: (name: string, changes: 'park' | 'carry') => Promise<CommitFailure | undefined>
  createBranch: (name: string) => Promise<CommitFailure | undefined>
  renameBranch: (from: string, to: string) => Promise<CommitFailure | undefined>
  deleteBranch: (name: string, force: boolean) => Promise<CommitFailure | undefined>
  restoreParked: () => Promise<CommitFailure | undefined>
  /** Merge, rebase or cherry-pick that waits (M6-11): tell Git a file is resolved, go on, cancel. */
  markResolved: (paths: string[]) => Promise<CommitFailure | undefined>
  continueOperation: () => Promise<CommitFailure | undefined>
  abortOperation: () => Promise<CommitFailure | undefined>
  mergeBranch: (name: string) => Promise<CommitFailure | undefined>
  scan: () => Promise<void>
  /** Commits the ticked files; the error is the reason code (`hook`, `no-identity` …) with Git's words. */
  commit: (message: {
    subject: string
    body: string
    amend: boolean
  }) => Promise<CommitFailure | undefined>
  undoCommit: () => Promise<boolean>
  clearCommitted: () => void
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
  head: undefined,
  parked: [] as string[],
  findings: undefined,
  committed: undefined,
}

let loadCount = 0

export const useGitStore = create<GitState>()((set, get) => {
  const loadVault = async (path: string, reveal: boolean): Promise<void> => {
    try {
      const answer = await unwrap(window.playwerk.git.vaultDiff({ path, reveal }))
      if (get().selected === path) set({ vaultDiff: answer })
    } catch {
      if (get().selected === path) set({ vaultDiff: undefined })
    }
  }

  const loadDiff = async (path: string | undefined): Promise<void> => {
    if (path === undefined) return set({ diff: undefined, vaultDiff: undefined })
    void loadVault(path, get().revealValues)
    try {
      const answer = await unwrap(window.playwerk.git.diff({ path }))
      // The selection may have moved on while Git was answering.
      if (get().selected === path) set({ diff: answer.status === 'ok' ? answer.diff : undefined })
    } catch {
      if (get().selected === path) set({ diff: undefined })
    }
  }

  const afterBranchCall = async (call: Promise<unknown>): Promise<CommitFailure | undefined> => {
    try {
      await unwrap(call as never)
      await get().load()
      return undefined
    } catch (error) {
      await get().load()
      return failureOf(error)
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
    vaultDiff: undefined,
    revealValues: false,
    async setRevealValues(on) {
      set({ revealValues: on })
      const path = get().selected
      if (path !== undefined) await loadVault(path, on)
    },
    async reloadVaultDiff() {
      const path = get().selected
      if (path !== undefined) await loadVault(path, get().revealValues)
    },
    async select(path) {
      // The values were shown for the file that was on screen; a new file starts hidden again.
      set({ selected: path, diff: undefined, vaultDiff: undefined, revealValues: false })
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
    checkedPaths() {
      const { changes, unchecked } = get()
      return changes
        .filter((change) => !unchecked[change.path])
        .flatMap((change) => (change.oldPath ? [change.path, change.oldPath] : [change.path]))
    },
    switchBranch: (name, changes) =>
      afterBranchCall(window.playwerk.git.switchBranch({ name, changes })),
    createBranch: (name) => afterBranchCall(window.playwerk.git.createBranch({ name })),
    renameBranch: (from, to) => afterBranchCall(window.playwerk.git.renameBranch({ from, to })),
    deleteBranch: (name, force) =>
      afterBranchCall(window.playwerk.git.deleteBranch({ name, force })),
    restoreParked: () => afterBranchCall(window.playwerk.git.restoreParked()),
    markResolved: (paths) => afterBranchCall(window.playwerk.git.markResolved({ paths })),
    continueOperation: () => afterBranchCall(window.playwerk.git.continueOperation()),
    abortOperation: () => afterBranchCall(window.playwerk.git.abortOperation()),
    mergeBranch: (name) => afterBranchCall(window.playwerk.git.mergeBranch({ name })),
    async scan() {
      const paths = get()
        .changes.filter((change) => !get().unchecked[change.path] && change.kind !== 'deleted')
        .map((change) => change.path)
      if (paths.length === 0) return set({ findings: [] })
      try {
        const result = await unwrap(window.playwerk.check.secrets({ paths }))
        // The ticks may have changed while the scan ran.
        set({ findings: result.status === 'ok' ? result.findings : [] })
      } catch {
        set({ findings: [] })
      }
    },
    async commit({ subject, body, amend }) {
      try {
        const { sha } = await unwrap(
          window.playwerk.git.commit({ paths: get().checkedPaths(), subject, body, amend }),
        )
        set({ committed: { sha, subject } })
        await get().load()
        return undefined
      } catch (error) {
        return failureOf(error)
      }
    },
    async undoCommit() {
      try {
        await unwrap(window.playwerk.git.undoCommit())
        set({ committed: undefined })
        await get().load()
        return true
      } catch {
        return false
      }
    },
    clearCommitted: () => set({ committed: undefined }),
    async discard(paths) {
      await unwrap(window.playwerk.git.discard({ paths }))
      await get().load()
    },
    async load() {
      // Loads overlap (the view reloads on every change of the repository, an action reloads once
      // more): only the newest one may write its answer, or an old one could bring a stale state back.
      const mine = ++loadCount
      try {
        const changes = await unwrap(window.playwerk.git.changes())
        if (mine !== loadCount) return
        if (changes.status !== 'ok') {
          set({ ...none, repo: changes.status })
          return
        }
        const overview = await unwrap(window.playwerk.git.overview())
        const head = await unwrap(window.playwerk.git.head())
        const parked = await unwrap(window.playwerk.git.parked()).catch(() => [] as string[])
        if (mine !== loadCount) return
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
          head: head.status === 'ok' ? head : undefined,
          parked,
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
