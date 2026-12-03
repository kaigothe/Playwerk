import { chmod, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { MAX_EDITABLE_BYTES, type FileContent, type FileStat } from '@shared/workspace'
import { WorkspaceError } from './actions'
import { assertNotProtected, normaliseRelative, resolveInside } from './safe-path'

const VAULT_HEADER = '$ANSIBLE_VAULT;'
const BINARY_PROBE_BYTES = 8000

/** The file was changed by someone else after it was read. */
export class ConflictError extends Error {
  constructor(path: string) {
    super(`conflict: ${path}`)
    this.name = 'ConflictError'
  }
}

/** The path is a folder, not a file. */
export class NotAFileError extends Error {
  constructor(path: string) {
    super(`not-a-file: ${path}`)
    this.name = 'NotAFileError'
  }
}

async function statOrUndefined(path: string): Promise<FileStat | undefined> {
  try {
    const info = await stat(path)
    return { mtimeMs: info.mtimeMs, size: info.size }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Reads a file for the editor. What cannot be edited as text (encrypted with Vault, binary,
 * too large) is reported as such, without its content: an encrypted file's ciphertext is of no
 * use in an editor, and sending megabytes of binary into the window would only slow it down.
 */
export async function readTextFile(root: string, path: string): Promise<FileContent> {
  const rel = normaliseRelative(path)
  const absolute = await resolveInside(root, rel)

  const info = await statOrUndefined(absolute)
  if (!info) throw new WorkspaceError('not-found', rel)
  if ((await stat(absolute)).isDirectory()) throw new NotAFileError(rel)
  if (info.size > MAX_EDITABLE_BYTES) return { ...info, kind: 'too-large' }

  const buffer = await readFile(absolute)
  const probe = buffer.subarray(0, BINARY_PROBE_BYTES)

  // A vault file is text (base64), so it is checked before the binary test.
  if (probe.toString('latin1').startsWith(VAULT_HEADER)) return { ...info, kind: 'vault' }
  if (probe.includes(0)) return { ...info, kind: 'binary' }

  const bom = buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
  try {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(
      bom ? buffer.subarray(3) : buffer,
    )
    return { ...info, kind: 'text', content, bom }
  } catch {
    // Not UTF-8: opening it would show replacement characters, and saving would destroy the file.
    return { ...info, kind: 'binary' }
  }
}

export interface WriteOptions {
  /**
   * The modification time the editor saw when it read the file. When the file has a different one
   * now, someone else changed it and nothing is written (ConflictError). Left out, the file is
   * written regardless: the user chose to overwrite.
   */
  expectedMtimeMs?: number | undefined
  bom?: boolean | undefined
}

/**
 * Writes a text file: to a temporary file next to it, then moved over it, so a crash or a full
 * disk never leaves half a file. The permissions of the old file stay (a script stays
 * executable), and a symbolic link inside the project is written through, not replaced.
 */
export async function writeTextFile(
  root: string,
  path: string,
  content: string,
  options: WriteOptions = {},
): Promise<FileStat> {
  const rel = normaliseRelative(path)
  assertNotProtected(rel)
  const requested = await resolveInside(root, rel)

  // Write to what a link points to; resolveInside has checked that it is inside the project.
  let target = requested
  try {
    target = await realpath(requested)
  } catch {
    // The file does not exist (yet): it is created at the requested place.
  }

  const current = await statOrUndefined(target)
  if (current && (await stat(target)).isDirectory()) throw new NotAFileError(rel)
  if (
    current &&
    options.expectedMtimeMs !== undefined &&
    current.mtimeMs !== options.expectedMtimeMs
  ) {
    throw new ConflictError(rel)
  }

  await mkdir(dirname(target), { recursive: true })
  const temporary = join(dirname(target), `.${randomBytes(6).toString('hex')}.playwerk-tmp`)
  const data = Buffer.concat([
    options.bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0),
    Buffer.from(content, 'utf8'),
  ])
  try {
    await writeFile(temporary, data, { flag: 'wx' })
    if (current) await chmod(temporary, (await stat(target)).mode & 0o7777)
    await rename(temporary, target)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }

  const written = await statOrUndefined(target)
  if (!written) throw new WorkspaceError('not-found', rel)
  return written
}

/**
 * Modification time and size of several files at once; `null` for one that is gone. For finding
 * out which open files changed outside the editor. Paths that lead out of the project are
 * reported as gone, not as an error: one bad path must not hide the others.
 */
export async function statFiles(
  root: string,
  paths: string[],
): Promise<Record<string, FileStat | null>> {
  const entries = await Promise.all(
    paths.map(async (path): Promise<[string, FileStat | null]> => {
      try {
        return [path, (await statOrUndefined(await resolveInside(root, path))) ?? null]
      } catch {
        return [path, null]
      }
    }),
  )
  return Object.fromEntries(entries)
}
