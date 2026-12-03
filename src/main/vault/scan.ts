import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { HIDDEN_DIRECTORIES } from '@shared/workspace'
import { parseVaultHeader } from './header'

export interface FoundVaultFile {
  /** Path relative to the project. */
  path: string
  id: string
}

const MAX_DEPTH = 6
const MAX_FILES_LOOKED_AT = 3000
const MAX_FILE_BYTES = 5 * 1024 * 1024

async function header(absolute: string): Promise<string> {
  let handle
  try {
    handle = await open(absolute, 'r')
    const buffer = Buffer.alloc(80)
    const { bytesRead } = await handle.read(buffer, 0, 80, 0)
    return buffer.toString('latin1', 0, bytesRead)
  } catch {
    return ''
  } finally {
    await handle?.close()
  }
}

/**
 * Encrypted files of a project, found by their header, not by their name. Looks at a bounded
 * number of files and stops early when `wanted` says it has what it needs, so a large project
 * costs little. Used to check a password against a real file of its vault.
 */
export async function findVaultFiles(
  root: string,
  wanted: (found: FoundVaultFile[]) => boolean = () => false,
): Promise<FoundVaultFile[]> {
  const found: FoundVaultFile[] = []
  let looked = 0

  const walk = async (relative: string, depth: number): Promise<boolean> => {
    let entries
    try {
      entries = await readdir(join(root, relative), { withFileTypes: true })
    } catch {
      return false
    }
    // Files before folders: a vault file is usually near the top of a project.
    entries.sort(
      (a, b) => Number(a.isDirectory()) - Number(b.isDirectory()) || a.name.localeCompare(b.name),
    )

    for (const entry of entries) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (entry.isDirectory()) {
        if ((HIDDEN_DIRECTORIES as readonly string[]).includes(entry.name) || depth >= MAX_DEPTH)
          continue
        if (await walk(path, depth + 1)) return true
      } else if (entry.isFile()) {
        if (++looked > MAX_FILES_LOOKED_AT) return true
        const parsed = parseVaultHeader(await header(join(root, path)))
        if (parsed) {
          found.push({ path, id: parsed.id })
          if (wanted(found)) return true
        }
      }
    }
    return false
  }

  await walk('', 0)
  return found
}

export { MAX_FILE_BYTES }
