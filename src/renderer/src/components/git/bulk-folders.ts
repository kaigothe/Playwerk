import type { GitChange } from '@shared/git'

/** A folder with more new files than this is shown as one entry (generated content, not work). */
export const BULK_LIMIT = 200

export interface BulkFolder {
  /** Relative to the project, without a trailing slash. */
  folder: string
  /** The new files in it, all levels. */
  paths: string[]
}

/**
 * The topmost folders that hold more than `limit` new (untracked) files. A local Ansible
 * collection cache (`.ansible/collections`) can bring thousands; as single lines they would
 * bury the work, and as ticked boxes they would end up in the next commit.
 */
export function findBulkFolders(changes: GitChange[], limit = BULK_LIMIT): BulkFolder[] {
  const untracked = changes.filter((change) => change.kind === 'untracked')
  if (untracked.length <= limit) return []
  const counts = new Map<string, number>()
  const prefixes = (path: string): string[] => {
    const parts = path.split('/').slice(0, -1)
    return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
  }
  for (const change of untracked) {
    for (const prefix of prefixes(change.path)) counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
  }
  const folders = new Map<string, string[]>()
  for (const change of untracked) {
    const top = prefixes(change.path).find((prefix) => (counts.get(prefix) ?? 0) > limit)
    if (top === undefined) continue
    folders.set(top, [...(folders.get(top) ?? []), change.path])
  }
  return [...folders]
    .map(([folder, paths]) => ({ folder, paths }))
    .sort((a, b) => a.folder.localeCompare(b.folder))
}
