/** Shared by the writing Git calls (M6-02). */

/** Why a Git command failed, in the terms the window translates. */
export type GitErrorCode =
  'no-auth' | 'unreachable' | 'rejected' | 'locked' | 'hook' | 'no-identity' | 'unknown'

export interface GitIdentity {
  name?: string
  email?: string
}

export type GitIdentityScope = 'global' | 'local'

/** One event of a long Git command's stream. */
export interface GitProgressEvent {
  type: 'progress'
  progress: GitProgress
}

/** Progress of a long command (fetch, pull, push, clone), read from Git's `--progress` output. */
export interface GitProgress {
  phase: string
  percent?: number
}
