import type { GitFileState } from './workspace'

/** For the window: the state of `path` including what is inherited from a folder above it. */
export function stateForPath(
  files: Record<string, GitFileState>,
  path: string,
): GitFileState | undefined {
  const direct = files[path]
  if (direct) return direct
  // Untracked and ignored folders are listed once, with a trailing slash.
  const parts = path.split('/')
  for (let i = parts.length - 1; i >= 1; i--) {
    const folder = files[`${parts.slice(0, i).join('/')}/`]
    if (folder) return folder
  }
  return files[`${path}/`]
}
