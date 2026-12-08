import type { SecretFinding } from './secrets/scan'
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

/** The parts of the setup assistant (M6-04), in the order they run. */
export type GitSetupStep = 'init' | 'gitignore' | 'hook' | 'commit'

/** What the assistant needs to know before it starts. */
export interface GitSetupInfo {
  /** `init.defaultBranch` of the user's Git configuration, else `main`. */
  defaultBranch: string
  identity: GitIdentity
  hasRepo: boolean
  hasCommits: boolean
  hasRemote: boolean
  /** The current branch of an existing repository. */
  branch?: string
}

export type GitSetupResult =
  | { status: 'done'; steps: GitSetupStep[]; sha: string; hookNote?: string }
  | {
      status: 'secrets'
      steps: GitSetupStep[]
      findings: SecretFinding[]
      hookNote?: string
    }
  | {
      status: 'failed'
      steps: GitSetupStep[]
      failed: GitSetupStep
      code: GitErrorCode
      message: string
    }

/** What `git ls-remote` found at an address. */
export type GitRemoteCheck =
  | { state: 'empty' }
  | { state: 'content' }
  | { state: 'unreachable'; code: GitErrorCode; message: string }
