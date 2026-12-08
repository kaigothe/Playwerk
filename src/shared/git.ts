/** What the Git view reads from a repository (M6-01). Paths are relative to the project folder. */

export type ChangeKind = 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted'

export interface GitChange {
  path: string
  kind: ChangeKind
  /** The path before a rename. */
  oldPath?: string
  /** The change is (partly) in the index / in the work tree. */
  staged: boolean
  unstaged: boolean
}

export interface DiffLine {
  type: 'context' | 'add' | 'del'
  /** Line number in the old / new file; none for added / deleted lines. */
  oldNo?: number
  newNo?: number
  text: string
  /** "\ No newline at end of file" followed this line. */
  noNewline?: boolean
}

export interface DiffHunk {
  /** The `@@ … @@ heading` line. */
  header: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: DiffLine[]
}

export type FileDiff =
  | {
      status: 'text'
      hunks: DiffHunk[]
      additions: number
      deletions: number
      mode?: { from: string; to: string }
    }
  | { status: 'binary' }
  | { status: 'empty' }
  /** Over the limits (1 MB or 5,000 lines): not loaded, open the file in the editor. */
  | { status: 'too-large' }

export interface CommitInfo {
  sha: string
  parents: string[]
  author: string
  email: string
  /** ISO 8601. */
  date: string
  subject: string
  body: string
  /** Branches and tags that point at the commit. */
  refs: string[]
  /** Not yet on the upstream branch; false when there is no upstream. */
  unpushed: boolean
}

export interface CommitFile {
  path: string
  kind: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied' | 'type-changed'
  oldPath?: string
}

export interface BranchInfo {
  name: string
  /** A branch that exists only on a remote (`origin/main`). */
  remote: boolean
  current: boolean
  sha: string
  /** ISO 8601, of the last commit. */
  date: string
  upstream?: string
  ahead?: number
  behind?: number
  /** The upstream branch was deleted on the remote. */
  gone?: boolean
}

export interface RemoteInfo {
  name: string
  /** URLs without user name or token. */
  fetchUrl: string
  pushUrl: string
}

export interface StashInfo {
  ref: string
  message: string
  date: string
}

export const DIFF_MAX_BYTES = 1024 * 1024
export const DIFF_MAX_LINES = 5000
export const LOG_PAGE_SIZE = 100

/** The answer of every reading call: `no-repo` when the project is not in a repository, `no-git` without Git. */
export type GitRead<T> = ({ status: 'ok' } & T) | { status: 'no-repo' | 'no-git' }

export interface GitOverview {
  /** Something is half done and waits for the user. */
  operation?: 'merge' | 'rebase' | 'cherry-pick'
  /** Which commit of a rebase is being applied (`step` of `total`). */
  progress?: { step: number; total: number }
  branches: BranchInfo[]
  remotes: RemoteInfo[]
  stashes: StashInfo[]
}

export interface GitLogPage {
  commits: CommitInfo[]
  hasMore: boolean
  hasUpstream: boolean
}

/**
 * The diff of a file that holds encrypted values (M6-10), as readable text with the values hidden
 * (`••••••••`); only an explicit "show values" brings them. `plain`: nothing encrypted in it, show
 * the ordinary diff.
 */
export type VaultDiffResult =
  | { status: 'plain' }
  /** An encrypted file whose vault is locked (or the password is wrong): only "changed" is known. */
  | { status: 'locked'; id: string }
  | {
      status: 'ok'
      diff: FileDiff
      /** The whole file is encrypted, or single `!vault` values in it are. */
      encrypted: 'file' | 'values'
      /** Vault IDs whose values could not be decrypted (locked); their lines show as changed blobs. */
      lockedIds: string[]
      revealed: boolean
    }
