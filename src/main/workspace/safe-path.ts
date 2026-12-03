import { realpath } from 'node:fs/promises'
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { HIDDEN_DIRECTORIES } from '@shared/workspace'

/** The path points outside the project, or is not an acceptable path. */
export class UnsafePathError extends Error {
  constructor(
    readonly reason: 'absolute' | 'outside' | 'protected' | 'empty' | 'invalid-name',
    path: string,
  ) {
    super(`${reason}: ${path}`)
    this.name = 'UnsafePathError'
  }
}

/** A relative project path in `/` notation, no `..`, no absolute parts. Empty is the project. */
export function normaliseRelative(path: string): string {
  if (path.includes('\0')) throw new UnsafePathError('invalid-name', path)
  if (isAbsolute(path) || /^[A-Za-z]:/.test(path)) throw new UnsafePathError('absolute', path)
  const parts = normalize(path)
    .split(/[\\/]/)
    .filter((part) => part !== '' && part !== '.')
  if (parts.includes('..')) throw new UnsafePathError('outside', path)
  return parts.join('/')
}

/**
 * The absolute path for a project-relative one. Throws when it would lead out of the project:
 * through `..`, or through a symbolic link whose target is outside. The window is not trusted
 * with paths, so every call that touches the disk goes through here.
 */
export async function resolveInside(root: string, path: string): Promise<string> {
  const rel = normaliseRelative(path)
  const absolute = resolve(root, rel)
  const realRoot = await realpath(root)

  // The path may not exist yet (create, rename target): check its nearest existing parent.
  let probe = absolute
  for (;;) {
    try {
      const real = await realpath(probe)
      const inside = relative(realRoot, real)
      if (inside.startsWith('..') || isAbsolute(inside)) throw new UnsafePathError('outside', path)
      break
    } catch (error) {
      if (error instanceof UnsafePathError) throw error
      const parent = resolve(probe, '..')
      if (parent === probe) throw new UnsafePathError('outside', path)
      probe = parent
    }
  }
  return absolute
}

/** Names that cannot be created, renamed or removed from the app: the project folder and `.git`. */
export function assertNotProtected(path: string): void {
  const rel = normaliseRelative(path)
  if (rel === '') throw new UnsafePathError('empty', path)
  if (rel.split('/').some((part) => part === '.git')) throw new UnsafePathError('protected', path)
}

/** A single file or folder name: no separators, not `.` or `..`, not empty. */
export function assertValidName(name: string): void {
  if (
    name.trim() === '' ||
    name === '.' ||
    name === '..' ||
    name.includes('/') ||
    name.includes('\\') ||
    name.includes('\0')
  ) {
    throw new UnsafePathError('invalid-name', name)
  }
}

export function isHiddenDirectoryName(name: string): boolean {
  return (HIDDEN_DIRECTORIES as readonly string[]).includes(name)
}

export const projectPath = (root: string, rel: string): string => join(root, ...rel.split('/'))
export { sep }
