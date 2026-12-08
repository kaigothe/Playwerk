import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'

/**
 * Whether a rebase is running: Git's own folder for it exists. The ref `REBASE_HEAD` is no sign:
 * some Git versions leave it behind after a rebase that ended well.
 */
export async function rebaseRunning(
  folder: string,
  gitPath: (name: string) => Promise<string | undefined>,
): Promise<boolean> {
  for (const name of ['rebase-merge', 'rebase-apply']) {
    const path = await gitPath(name)
    if (path === undefined) continue
    const info = await stat(resolve(folder, path)).catch(() => undefined)
    if (info?.isDirectory()) return true
  }
  return false
}
