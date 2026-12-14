import { cp, lstat, mkdir, rename, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { roleFiles, ROLE_FOLDERS, validRoleName } from '@shared/role'
import { assertNotProtected, assertValidName, normaliseRelative, resolveInside } from './safe-path'

/** The file operation cannot be done for a reason the user can fix. */
export class WorkspaceError extends Error {
  constructor(
    readonly reason: 'exists' | 'not-found' | 'invalid',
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
  // A folder cannot be moved into itself.
  if (toRel.startsWith(`${fromRel}/`)) throw new WorkspaceError('invalid', toRel)
  await rename(source, target)
}

/**
 * Copies a file or a folder (with everything in it) within the project. The target must not
 * exist and its folder must. Links are copied as links, not followed.
 */
export async function copyEntry(root: string, from: string, to: string): Promise<void> {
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
  if (toRel.startsWith(`${fromRel}/`)) throw new WorkspaceError('invalid', toRel)
  // `.git` inside a copied folder stays behind: a copy of a repository's internals is no copy.
  await cp(source, target, {
    recursive: true,
    errorOnExist: true,
    force: false,
    verbatimSymlinks: true,
    filter: (path) => basename(path) !== '.git',
  })
}

/**
 * Creates the folders and starter files of an Ansible role in `dir` (a folder named `roles`).
 * The name is a role name: lower case letters, digits and underscores.
 */
export async function createRole(root: string, dir: string, name: string): Promise<void> {
  const dirRel = normaliseRelative(dir)
  assertNotProtected(dirRel)
  if (basename(dirRel) !== 'roles') throw new WorkspaceError('invalid', dirRel)
  if (!validRoleName(name)) throw new WorkspaceError('invalid', name)
  const rolesDir = await resolveInside(root, dirRel)
  const roleDir = await resolveInside(root, `${dirRel}/${name}`)

  // The top-level folder `roles` is made when the project has none yet (a new role from the Baukasten);
  // for any other folder it has to exist.
  if (!(await exists(rolesDir))) {
    if (dirRel !== 'roles') throw new WorkspaceError('not-found', dirRel)
    await mkdir(rolesDir)
  }
  if (await exists(roleDir)) throw new WorkspaceError('exists', `${dirRel}/${name}`)
  await mkdir(roleDir)
  for (const folder of ROLE_FOLDERS) await mkdir(`${roleDir}/${folder}`)
  for (const [file, content] of Object.entries(roleFiles(name)))
    await writeFile(`${roleDir}/${file}`, content, { flag: 'wx' })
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

/**
 * Writes the files of a new role made by the assistant (`roles/<name>`); an existing role is never
 * touched. The paths come from `generateRole`, which only makes paths inside `roles/<name>`.
 */
export async function writeGeneratedRole(
  root: string,
  name: string,
  files: { path: string; content: string }[],
): Promise<string[]> {
  if (!validRoleName(name)) throw new WorkspaceError('invalid', name)
  const roleRel = `roles/${name}`
  const roleDir = await resolveInside(root, roleRel)
  if (await exists(roleDir)) throw new WorkspaceError('exists', roleRel)
  await mkdir(roleDir, { recursive: true })
  const written: string[] = []
  for (const file of files) {
    const rel = normaliseRelative(file.path)
    if (!rel.startsWith(`${roleRel}/`)) throw new WorkspaceError('invalid', rel)
    const absolute = await resolveInside(root, rel)
    await mkdir(dirname(absolute), { recursive: true })
    await writeFile(absolute, file.content, { flag: 'wx' })
    written.push(rel)
  }
  return written
}
