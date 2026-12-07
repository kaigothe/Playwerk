import { readdir } from 'node:fs/promises'
import { isHiddenDirectoryName, normaliseRelative, resolveInside } from './safe-path'

/** Enough for a big project; a list that long is cut, and the palette says nothing about it. */
export const MAX_PATHS = 20_000

/**
 * The files of the project (not folders, not what lies in `.git`, `node_modules` or `.venv`),
 * as paths relative to the project in `/` notation, for the command palette. Links to folders
 * are not followed. Folders are read breadth first, so a cut list keeps the top levels.
 */
export async function listPaths(root: string, limit = MAX_PATHS): Promise<string[]> {
  const base = await resolveInside(root, normaliseRelative(''))
  const found: string[] = []
  let level = ['']
  while (level.length > 0 && found.length < limit) {
    const next: string[] = []
    for (const dir of level) {
      let entries
      try {
        entries = await readdir(dir === '' ? base : `${base}/${dir}`, { withFileTypes: true })
      } catch {
        continue
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        const path = dir === '' ? entry.name : `${dir}/${entry.name}`
        if (entry.isDirectory()) {
          if (!isHiddenDirectoryName(entry.name)) next.push(path)
        } else if (found.length < limit) {
          found.push(path)
        }
      }
    }
    level = next
  }
  return found
}
