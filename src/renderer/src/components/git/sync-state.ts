import type { GitStatus } from '@shared/workspace'

/** What the sync button of the Git bar offers, from the repository's state. */
export type SyncState =
  | { kind: 'connect' }
  | { kind: 'publish' }
  | { kind: 'pull'; behind: number }
  | { kind: 'push'; ahead: number }
  | { kind: 'fetch' }

/**
 * No remote: "connect"; a branch without upstream: "publish"; behind (also when ahead as well,
 * because the pull comes first): "pull"; ahead: "push"; otherwise "fetch".
 */
export function syncState(status: GitStatus, remotes: number): SyncState {
  if (remotes === 0) return { kind: 'connect' }
  if (!status.upstream) return { kind: 'publish' }
  if ((status.behind ?? 0) > 0) return { kind: 'pull', behind: status.behind ?? 0 }
  if ((status.ahead ?? 0) > 0) return { kind: 'push', ahead: status.ahead ?? 0 }
  return { kind: 'fetch' }
}
