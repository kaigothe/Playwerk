import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readGitStatus } from '../../src/main/git/status'
import { LocalController } from '../../src/main/bridge/local-controller'
import { git, repoWith, tempDir, writeFiles } from './git-helpers'
import { hasCommand, isCI } from './helpers'

const gitAvailable = await hasCommand('git')
const controller = new LocalController(process.env as Record<string, string>)

describe.skipIf(!gitAvailable && !isCI)('readGitStatus with real Git', () => {
  it('reports every kind of change, and the branch', async () => {
    const root = await repoWith({
      'a.yml': 'a',
      'b.yml': 'b',
      'c.yml': 'c',
      '.gitignore': 'ignored.log\n',
    })
    await writeFile(join(root, 'a.yml'), 'changed')
    await rm(join(root, 'b.yml'))
    await git(root, 'mv', 'c.yml', 'renamed.yml')
    await writeFiles(root, { 'new.yml': 'n', 'ignored.log': 'x', 'dir/inner.yml': 'i' })
    await git(root, 'add', 'new.yml')

    const status = await readGitStatus(controller, root)
    expect(status).toMatchObject({ isRepo: true, branch: 'main' })
    expect(status.files).toEqual({
      'a.yml': 'modified',
      'b.yml': 'deleted',
      'renamed.yml': 'renamed',
      'new.yml': 'added',
      'ignored.log': 'ignored',
      'dir/': 'untracked',
    })
    expect(status.dirtyDirs).toEqual(['', 'dir'])
  })

  it('has no changes for a clean repository', async () => {
    const root = await repoWith({ 'a.yml': 'a' })
    expect(await readGitStatus(controller, root)).toEqual({
      isRepo: true,
      branch: 'main',
      files: {},
      dirtyDirs: [],
    })
  })

  it('works before the first commit', async () => {
    const root = await tempDir('fresh')
    await git(root, 'init', '-q', '-b', 'trunk')
    await writeFiles(root, { 'a.yml': 'a' })
    expect(await readGitStatus(controller, root)).toMatchObject({
      isRepo: true,
      branch: 'trunk',
      files: { 'a.yml': 'untracked' },
    })
  })

  it('names the commit when HEAD is detached', async () => {
    const root = await repoWith({ 'a.yml': 'a' })
    const sha = (await git(root, 'rev-parse', 'HEAD')).trim()
    await git(root, 'checkout', '-q', '--detach')
    expect(await readGitStatus(controller, root)).toMatchObject({
      detached: true,
      branch: sha.slice(0, 7),
    })
  })

  it('reports how far a branch is ahead of and behind its upstream', async () => {
    const origin = await repoWith({ 'a.yml': 'a' })
    const clone = await tempDir('clone')
    await git(clone, 'clone', '-q', origin, '.')
    await writeFile(join(clone, 'local.yml'), 'l')
    await git(clone, 'add', '-A')
    await git(clone, 'commit', '-q', '-m', 'local')
    await writeFile(join(origin, 'remote.yml'), 'r')
    await git(origin, 'add', '-A')
    await git(origin, 'commit', '-q', '-m', 'remote')
    await git(clone, 'fetch', '-q')

    expect(await readGitStatus(controller, clone)).toMatchObject({
      upstream: 'origin/main',
      ahead: 1,
      behind: 1,
    })
  })

  it('makes paths relative when the project is a folder inside a repository', async () => {
    const root = await repoWith({ 'infra/ansible/site.yml': 's', 'app/main.py': 'm' })
    await writeFiles(root, {
      'infra/ansible/site.yml': 'changed',
      'app/main.py': 'changed',
      'infra/ansible/new.yml': 'n',
    })
    const status = await readGitStatus(controller, join(root, 'infra/ansible'))
    expect(status.files).toEqual({ 'site.yml': 'modified', 'new.yml': 'untracked' })
  })

  it('says "not a repository" without an error outside of one', async () => {
    const folder = await tempDir('plain')
    await mkdir(join(folder, 'sub'))
    expect(await readGitStatus(controller, folder)).toEqual({
      isRepo: false,
      files: {},
      dirtyDirs: [],
    })
  })

  it('says the same when Git is not installed', async () => {
    const folder = await tempDir('nogit')
    const withoutGit = new LocalController({ PATH: '/nonexistent' })
    expect(await readGitStatus(withoutGit, folder)).toMatchObject({ isRepo: false })
  })

  it("does not take the index lock, so it cannot make the user's own git command fail", async () => {
    const root = await repoWith({ 'a.yml': 'a' })
    await writeFile(join(root, 'a.yml'), 'changed')
    await readGitStatus(controller, root)
    // With the lock taken and held by someone else, a status that wants it would fail; ours does not.
    await writeFile(join(root, '.git', 'index.lock'), '')
    expect(await readGitStatus(controller, root)).toMatchObject({
      isRepo: true,
      files: { 'a.yml': 'modified' },
    })
  })
})
