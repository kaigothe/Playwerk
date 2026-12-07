import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { revertCommit } from '../../src/main/git/revert'
import type { GitCommandError } from '../../src/main/git/writer'
import { GitWriteInputError, GitWriter } from '../../src/main/git/writer'
import { LocalController } from '../../src/main/bridge/local-controller'
import { git, repoWith } from './git-helpers'
import { hasCommand, isCI } from './helpers'

const gitAvailable = await hasCommand('git')
const writerIn = (root: string) => {
  const env = {
    ...(process.env as Record<string, string>),
    GIT_AUTHOR_NAME: 'T',
    GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 'T',
    GIT_COMMITTER_EMAIL: 't@example.com',
  }
  return new GitWriter(new LocalController(env), root, env)
}
const head = async (root: string) => (await git(root, 'rev-parse', 'HEAD')).trim()

describe.skipIf(!gitAvailable && !isCI)('revertCommit with real Git', () => {
  it('adds a commit that takes the change back', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    await writeFile(join(root, 'a.yml'), 'b\n')
    await git(root, 'commit', '-q', '-am', 'Change')
    const changed = await head(root)
    const sha = await revertCommit(writerIn(root), changed)
    expect(sha).toBe(await head(root))
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('a\n')
    expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Revert "Change"')
  })

  it('refuses with uncommitted changes and for a merge commit', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    await git(root, 'switch', '-q', '-c', 'side')
    await writeFile(join(root, 's.yml'), 's\n')
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'side')
    await git(root, 'switch', '-q', 'main')
    await writeFile(join(root, 'm.yml'), 'm\n')
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'main')
    await git(root, 'merge', '-q', '--no-ff', '-m', 'merge', 'side')
    const merge = await head(root)
    await expect(revertCommit(writerIn(root), merge)).rejects.toThrow(/merge/i)
    await writeFile(join(root, 'a.yml'), 'dirty\n')
    await expect(revertCommit(writerIn(root), merge)).rejects.toBeInstanceOf(GitWriteInputError)
  })

  it('leaves the project clean when the commit cannot be made (no identity)', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    await writeFile(join(root, 'a.yml'), 'b\n')
    await git(root, 'commit', '-q', '-am', 'Change')
    const changed = await head(root)
    // An empty name is refused by Git whatever the machine's own configuration says.
    await git(root, 'config', '--local', 'user.name', '')
    const env = { ...(process.env as Record<string, string>) }
    delete env['GIT_AUTHOR_NAME']
    delete env['GIT_COMMITTER_NAME']
    const writer = new GitWriter(new LocalController(env), root, env)
    const error = await revertCommit(writer, changed).catch((e: unknown) => e)
    expect((error as GitCommandError).code).toBe('no-identity')
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('')
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('b\n')
  })

  it('cancels a revert that conflicts and leaves the project as it was', async () => {
    const root = await repoWith({ 'a.yml': 'one\n' })
    await writeFile(join(root, 'a.yml'), 'two\n')
    await git(root, 'commit', '-q', '-am', 'two')
    const two = await head(root)
    await writeFile(join(root, 'a.yml'), 'three\n')
    await git(root, 'commit', '-q', '-am', 'three')
    await expect(revertCommit(writerIn(root), two)).rejects.toThrow(/conflict/i)
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('')
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('three\n')
  })
})
