import { lstat, mkdir, rename, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { assertNotProtected, assertValidName, normaliseRelative, resolveInside } from './safe-path'

/** The file operation cannot be done for a reason the user can fix. */
export class WorkspaceError extends Error {
  constructor(
    readonly reason: 'exists' | 'not-found',
    path: string,
  ) {
    super(`${reason}: ${path}`)
    this.name = 'WorkspaceError'
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

/** Creates an empty file or a folder. Missing folders on the way are created; an existing path is an error. */
export async function createEntry(
  root: string,
  path: string,
  kind: 'file' | 'directory',
): Promise<void> {
  const rel = normaliseRelative(path)
  assertNotProtected(rel)
  assertValidName(basename(rel))
  const absolute = await resolveInside(root, rel)

  if (await exists(absolute)) throw new WorkspaceError('exists', rel)
  await mkdir(kind === 'directory' ? absolute : dirname(absolute), { recursive: true })
  if (kind === 'file') {
    try {
      // 'wx': fails instead of overwriting, in case the file appeared in the meantime.
      await writeFile(absolute, '', { flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new WorkspaceError('exists', rel)
      throw error
    }
  }
}

/** Renames or moves within the project. The target must not exist and its folder must. */
export async function renameEntry(root: string, from: string, to: string): Promise<void> {
  const fromRel = normaliseRelative(from)
  const toRel = normaliseRelative(to)
  assertNotProtected(fromRel)
  assertNotProtected(toRel)
  assertValidName(basename(toRel))
  const source = await resolveInside(root, fromRel)
  const target = await resolveInside(root, toRel)

  if (!(await exists(source))) throw new WorkspaceError('not-found', fromRel)
  if (await exists(target)) throw new WorkspaceError('exists', toRel)
  if (!(await exists(dirname(target)))) throw new WorkspaceError('not-found', dirname(toRel))
  await rename(source, target)
}

/** Moves to the system's trash, which can be undone there; nothing is deleted for good. */
export async function trashEntry(
  root: string,
  path: string,
  trash: (absolute: string) => Promise<void>,
): Promise<void> {
  const rel = normaliseRelative(path)
  assertNotProtected(rel)
  const absolute = await resolveInside(root, rel)
  if (!(await exists(absolute))) throw new WorkspaceError('not-found', rel)
  await trash(absolute)
}

/** The absolute path of an existing entry (or of the project folder for an empty path), for "show in Finder". */
export async function revealPath(root: string, path: string): Promise<string> {
  const rel = normaliseRelative(path)
  const absolute = await resolveInside(root, rel)
  if (!(await exists(absolute))) throw new WorkspaceError('not-found', rel)
  return absolute
}
