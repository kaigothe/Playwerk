import { readFile, writeFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  abortOperation,
  continueOperation,
  markResolved,
  mergeBranch,
  runningOperation,
  unresolvedFiles,
} from '../../src/main/git/operations'
import { GitReader } from '../../src/main/git/reader'
import { pullRemote } from '../../src/main/git/sync'
import { GitWriteInputError, GitWriter } from '../../src/main/git/writer'
import { LocalController } from '../../src/main/bridge/local-controller'
import { git, repoWith } from './git-helpers'
import { hasCommand, isCI } from './helpers'

const gitAvailable = await hasCommand('git')
const env = {
  ...(process.env as Record<string, string>),
  GIT_AUTHOR_NAME: 'T',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 'T',
  GIT_COMMITTER_EMAIL: 't@example.com',
}
const writerIn = (root: string) => new GitWriter(new LocalController(env), root, env)
const commitIn = async (root: string, file: string, text: string, message = `edit ${file}`) => {
  await writeFile(join(root, file), text)
  await git(root, 'add', '-A')
  await git(root, 'commit', '-q', '-m', message)
}

/** A clone that has a commit of its own and the remote one that conflicts with it, already fetched. */
async function conflictingPull() {
  const first = await repoWith({ 'a.yml': 'base\n', 'b.yml': 'b\n' })
  const bare = join(await mkdtemp(join(tmpdir(), 'pw-conf-bare-')), 'remote.git')
  await git(first, 'init', '-q', '--bare', '-b', 'main', bare)
  await git(first, 'remote', 'add', 'origin', bare)
  await git(first, 'push', '-q', '-u', 'origin', 'main')
  const other = join(await mkdtemp(join(tmpdir(), 'pw-conf-clone-')), 'second')
  await git(first, 'clone', '-q', bare, other)
  await commitIn(other, 'a.yml', 'theirs\n')
  await git(other, 'push', '-q')
  await commitIn(first, 'a.yml', 'ours\n')
  await commitIn(first, 'b.yml', 'b2\n')
  await pullRemote(writerIn(first), { park: false }).catch(() => undefined)
  return first
}

describe.skipIf(!gitAvailable && !isCI)('conflicts with real Git', () => {
  it('shows a stopped rebase with its progress and the conflicting file', async () => {
    const root = await conflictingPull()
    const writer = writerIn(root)
    expect(await runningOperation(writer)).toBe('rebase')
    expect(await unresolvedFiles(writer)).toEqual(['a.yml'])
    const overview = await new GitReader(new LocalController(env), root).overview()
    expect(overview).toMatchObject({
      status: 'ok',
      operation: 'rebase',
      progress: { step: 1, total: 2 },
    })
    const changes = await new GitReader(new LocalController(env), root).changes()
    expect(changes.status === 'ok' && changes.changes.find((c) => c.path === 'a.yml')?.kind).toBe(
      'conflicted',
    )
  })

  it('refuses to continue with conflicts, then continues once they are resolved', async () => {
    const root = await conflictingPull()
    const writer = writerIn(root)
    await expect(continueOperation(writer)).rejects.toBeInstanceOf(GitWriteInputError)
    await writeFile(join(root, 'a.yml'), 'resolved\n')
    await markResolved(writer, ['a.yml'])
    expect(await continueOperation(writer)).toEqual({ status: 'done' })
    expect(await runningOperation(writer)).toBeUndefined()
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('resolved\n')
    expect((await git(root, 'rev-list', '--merges', '--count', 'HEAD')).trim()).toBe('0')
    expect((await git(root, 'log', '-2', '--format=%s')).trim().split('\n')).toEqual([
      'edit b.yml',
      'edit a.yml',
    ])
  })

  it('cancelling brings the old state back', async () => {
    const root = await conflictingPull()
    const writer = writerIn(root)
    await abortOperation(writer)
    expect(await runningOperation(writer)).toBeUndefined()
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('ours\n')
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('')
    expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('edit b.yml')
    await expect(abortOperation(writer)).rejects.toBeInstanceOf(GitWriteInputError)
  })

  it('merges a branch, stops at a conflict, and finishes the merge commit', async () => {
    const root = await repoWith({ 'a.yml': 'base\n' })
    await git(root, 'switch', '-q', '-c', 'side')
    await commitIn(root, 'a.yml', 'side\n')
    await git(root, 'switch', '-q', 'main')
    await commitIn(root, 'a.yml', 'main\n')
    const writer = writerIn(root)
    expect(await mergeBranch(writer, 'side')).toEqual({ status: 'conflicts' })
    expect(await runningOperation(writer)).toBe('merge')
    const text = await readFile(join(root, 'a.yml'), 'utf8')
    expect(text).toContain('<<<<<<<')
    await writeFile(join(root, 'a.yml'), 'both\n')
    await markResolved(writer, ['a.yml'])
    expect(await continueOperation(writer)).toEqual({ status: 'done' })
    expect((await git(root, 'rev-list', '--merges', '--count', 'HEAD')).trim()).toBe('1')
  })

  it('cancels a merge, merges without conflict, and refuses odd cases', async () => {
    const root = await repoWith({ 'a.yml': 'base\n' })
    await git(root, 'switch', '-q', '-c', 'side')
    await commitIn(root, 'a.yml', 'side\n')
    await git(root, 'switch', '-q', 'main')
    const writer = writerIn(root)
    expect(await mergeBranch(writer, 'side')).toEqual({ status: 'done' })
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('side\n')
    await expect(mergeBranch(writer, 'main')).rejects.toBeInstanceOf(GitWriteInputError)
    await expect(mergeBranch(writer, 'nope')).rejects.toBeInstanceOf(GitWriteInputError)
    await writeFile(join(root, 'a.yml'), 'dirty\n')
    await expect(mergeBranch(writer, 'side')).rejects.toBeInstanceOf(GitWriteInputError)
  })
})

describe.skipIf(!gitAvailable && !isCI)('a rebase that ended', () => {
  it('is no running operation even when Git leaves REBASE_HEAD behind', async () => {
    const root = await conflictingPull()
    const writer = writerIn(root)
    // Resolved the way the user's own commit had it: the case that leaves the ref behind.
    await writeFile(join(root, 'a.yml'), 'ours\n')
    await markResolved(writer, ['a.yml'])
    expect(await continueOperation(writer)).toEqual({ status: 'done' })
    expect(await runningOperation(writer)).toBeUndefined()
    const overview = await new GitReader(new LocalController(env), root).overview()
    expect(overview.status === 'ok' && overview.operation).toBeFalsy()
  })
})
