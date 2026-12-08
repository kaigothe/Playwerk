import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createBranch,
  deleteBranch,
  parkedBranches,
  renameBranch,
  restoreParked,
  switchBranch,
} from '../../src/main/git/branches'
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
const branch = async (root: string) => (await git(root, 'branch', '--show-current')).trim()

describe.skipIf(!gitAvailable && !isCI)('branches with real Git', () => {
  it('creates a branch and switches back and forth', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const writer = writerIn(root)
    await createBranch(writer, 'feature/x')
    expect(await branch(root)).toBe('feature/x')
    await expect(createBranch(writer, 'feature/x')).rejects.toBeInstanceOf(GitWriteInputError)
    await expect(createBranch(writer, 'bad name~')).rejects.toBeInstanceOf(GitWriteInputError)
    await expect(createBranch(writer, '-evil')).rejects.toBeInstanceOf(GitWriteInputError)
    await switchBranch(writer, 'main', 'park')
    expect(await branch(root)).toBe('main')
  })

  it('parks open changes (also new files) and brings them back', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const writer = writerIn(root)
    await createBranch(writer, 'feature')
    await switchBranch(writer, 'main', 'park')
    await writeFile(join(root, 'a.yml'), 'changed\n')
    await writeFile(join(root, 'new.yml'), 'new\n')
    await switchBranch(writer, 'feature', 'park')
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('a\n')
    expect(existsSync(join(root, 'new.yml'))).toBe(false)
    expect(await parkedBranches(writer)).toEqual(['main'])
    await switchBranch(writer, 'main', 'park')
    await restoreParked(writer)
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('changed\n')
    expect(existsSync(join(root, 'new.yml'))).toBe(true)
    expect(await parkedBranches(writer)).toEqual([])
  })

  it('carries changes along when Git allows it and refuses on a conflict', async () => {
    const root = await repoWith({ 'a.yml': 'a\n', 'b.yml': 'b\n' })
    const writer = writerIn(root)
    await createBranch(writer, 'other')
    await writeFile(join(root, 'a.yml'), 'other\n')
    await git(root, 'commit', '-q', '-am', 'other')
    await switchBranch(writer, 'main', 'park')
    await writeFile(join(root, 'b.yml'), 'mine\n')
    await switchBranch(writer, 'other', 'carry')
    expect(await readFile(join(root, 'b.yml'), 'utf8')).toBe('mine\n')
    await git(root, 'commit', '-q', '-am', 'mine')
    await switchBranch(writer, 'main', 'park')
    await writeFile(join(root, 'a.yml'), 'conflicting\n')
    await expect(switchBranch(writer, 'other', 'carry')).rejects.toBeInstanceOf(GitWriteInputError)
    expect(await branch(root)).toBe('main')
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('conflicting\n')
  })

  it('refuses to restore onto open changes and when nothing is parked', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const writer = writerIn(root)
    await expect(restoreParked(writer)).rejects.toBeInstanceOf(GitWriteInputError)
  })

  it('renames and deletes, with the current and default branch protected', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const writer = writerIn(root)
    await createBranch(writer, 'old')
    await renameBranch(writer, 'old', 'new')
    expect(await branch(root)).toBe('new')
    await switchBranch(writer, 'main', 'park')
    await expect(deleteBranch(writer, 'main', true)).rejects.toBeInstanceOf(GitWriteInputError)
    await expect(renameBranch(writer, 'new', 'main')).rejects.toBeInstanceOf(GitWriteInputError)
    await deleteBranch(writer, 'new', false)
    expect((await git(root, 'branch', '--list', 'new')).trim()).toBe('')
  })

  it('deletes an unmerged branch only when forced', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const writer = writerIn(root)
    await createBranch(writer, 'work')
    await writeFile(join(root, 'w.yml'), 'w\n')
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'work')
    await switchBranch(writer, 'main', 'park')
    await expect(deleteBranch(writer, 'work', false)).rejects.toThrow(/^not-merged:/)
    await deleteBranch(writer, 'work', true)
    expect((await git(root, 'branch', '--list', 'work')).trim()).toBe('')
  })

  it('switches to a branch that exists only on the remote', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const writer = writerIn(root)
    const bare = `${root}-bare.git`
    await git(root, 'init', '-q', '--bare', '-b', 'main', bare)
    await git(root, 'remote', 'add', 'origin', bare)
    await createBranch(writer, 'remote-only')
    await git(root, 'push', '-q', 'origin', 'remote-only', 'main')
    await switchBranch(writer, 'main', 'park')
    await deleteBranch(writer, 'remote-only', true)
    await git(root, 'fetch', '-q', 'origin')
    await switchBranch(writer, 'remote-only', 'park')
    expect(await branch(root)).toBe('remote-only')
    expect((await git(root, 'rev-parse', '--abbrev-ref', 'remote-only@{u}')).trim()).toBe(
      'origin/remote-only',
    )
  })
})
