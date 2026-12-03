import { open, readdir } from 'node:fs/promises'
import { MAX_ENTRIES_PER_DIRECTORY, type DirectoryListing, type FileEntry } from '@shared/workspace'
import { classifyEntry, needsHead } from './classify'
import { isHiddenDirectoryName, normaliseRelative, resolveInside } from './safe-path'

/** Enough to see a vault header or the first `hosts:` line, without reading whole files. */
const HEAD_BYTES = 2048
const READ_CONCURRENCY = 64

async function readHead(path: string): Promise<string> {
  let handle
  try {
    handle = await open(path, 'r')
    const buffer = Buffer.alloc(HEAD_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } catch {
    return ''
  } finally {
    await handle?.close()
  }
}

/** Runs `task` over `items` with at most `limit` at a time, keeping the order of the results. */
async function mapLimited<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * The entries of one folder of the project: folders first, then files, each sorted by name.
 * Only the folder asked for is read, so opening a project with thousands of files costs one
 * `readdir`; deeper folders are read when the user opens them. `.git`, `node_modules` and
 * `.venv` are left out.
 */
export async function listDirectory(root: string, dir: string): Promise<DirectoryListing> {
  const rel = normaliseRelative(dir)
  const absolute = await resolveInside(root, rel)
  const dirents = await readdir(absolute, { withFileTypes: true })

  const visible = dirents
    .filter((entry) => !(entry.isDirectory() && isHiddenDirectoryName(entry.name)))
    .sort((a, b) => {
      const byKind = Number(b.isDirectory()) - Number(a.isDirectory())
      return byKind !== 0 ? byKind : collator.compare(a.name, b.name)
    })

  const truncated = visible.length > MAX_ENTRIES_PER_DIRECTORY
  const shown = visible.slice(0, MAX_ENTRIES_PER_DIRECTORY)

  const entries = await mapLimited(shown, READ_CONCURRENCY, async (entry): Promise<FileEntry> => {
    const path = rel === '' ? entry.name : `${rel}/${entry.name}`
    const isDirectory = entry.isDirectory()
    const isSymlink = entry.isSymbolicLink()
    // A link is never followed, so it is shown as what it is called, not as what it points to.
    const head =
      !isSymlink && needsHead(path, isDirectory)
        ? await readHead(`${absolute}/${entry.name}`)
        : undefined
    return {
      path,
      name: entry.name,
      isDirectory,
      isSymlink,
      kind: classifyEntry(path, isDirectory, head),
    }
  })

  return { dir: rel, entries, truncated }
}
