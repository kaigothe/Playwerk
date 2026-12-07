import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { normaliseRelative, resolveInside } from '../workspace/safe-path'
import { GitWriteInputError, type GitWriter } from './writer'

/**
 * Takes back changes of whole files (M6-05.4). Files that are in `HEAD` are restored from it, in
 * the index and the work tree (`git restore --source=HEAD --staged --worktree`). Files that are
 * not (new ones) are taken out of the index and moved to the trash, as in the explorer: nothing
 * is deleted for good. Without a first commit every file is a new one.
 */
export async function discardChanges(
  writer: GitWriter,
  root: string,
  paths: readonly string[],
  trash: (relative: string) => Promise<void>,
): Promise<void> {
  const rels = [...new Set(paths.map((path) => normaliseRelative(path)))]
  if (rels.some((rel) => rel === '' || rel === '.git' || rel.startsWith('.git/'))) {
    throw new GitWriteInputError('Not a file of the project.')
  }
  for (const rel of rels) await resolveInside(root, rel)

  let inHead = new Set<string>()
  const head = await writer
    .exec(['--literal-pathspecs', 'rev-parse', '--verify', '--quiet', 'HEAD'])
    .then(
      () => true,
      () => false,
    )
  if (head) {
    const listed = await writer.exec([
      '--literal-pathspecs',
      'ls-tree',
      '-r',
      '--name-only',
      '-z',
      'HEAD',
      '--',
      ...rels,
    ])
    inHead = new Set(listed.stdout.split('\0').filter(Boolean))
  }
  const restore = rels.filter((rel) => inHead.has(rel))
  const fresh = rels.filter((rel) => !inHead.has(rel))

  if (restore.length > 0) {
    await writer.exec([
      '--literal-pathspecs',
      'restore',
      '--source=HEAD',
      '--staged',
      '--worktree',
      '--',
      ...restore,
    ])
  }
  if (fresh.length > 0) {
    await writer.exec([
      '--literal-pathspecs',
      'rm',
      '-q',
      '--cached',
      '-f',
      '-r',
      '--ignore-unmatch',
      '--',
      ...fresh,
    ])
    for (const rel of fresh) await trash(rel).catch(() => undefined) // already gone is fine
  }
}

/** The `.gitignore` line for a path: anchored to the project and with special characters escaped. */
export function ignoreLine(rel: string): string {
  const escaped = rel
    .replace(/[\\*?[\]]/g, '\\$&')
    .replace(/^([#!])/, '\\$1')
    .replace(/ +$/, (spaces) => spaces.replace(/ /g, '\\ '))
  return `/${escaped}`
}

/** Adds a path to the project's `.gitignore` (created if missing); does nothing if it is already there. */
export async function addToGitignore(root: string, path: string): Promise<void> {
  const rel = normaliseRelative(path)
  if (rel === '' || rel === '.git' || rel.startsWith('.git/') || /[\r\n\0]/.test(rel)) {
    throw new GitWriteInputError('Not a file of the project.')
  }
  await resolveInside(root, rel)
  const file = join(root, '.gitignore')
  let text = ''
  try {
    text = await readFile(file, 'utf8')
  } catch {
    // none yet
  }
  const line = ignoreLine(rel)
  if (text.split(/\r?\n/).includes(line)) return
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  await writeFile(file, `${text}${text === '' || text.endsWith('\n') ? '' : eol}${line}${eol}`)
}
