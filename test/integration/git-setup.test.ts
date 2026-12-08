import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkRemote, connectRemote } from '../../src/main/git/remote'
import { setupInfo, setupRepository, type SetupDeps } from '../../src/main/git/setup'
import { GitWriteInputError, GitWriter } from '../../src/main/git/writer'
import { LocalController } from '../../src/main/bridge/local-controller'
import { git, repoWith, tempDir, writeFiles } from './git-helpers'
import { hasCommand, isCI } from './helpers'

const gitAvailable = await hasCommand('git')
const identity = {
  GIT_AUTHOR_NAME: 'T',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 'T',
  GIT_COMMITTER_EMAIL: 't@example.com',
}
const writerIn = (root: string, extra: Record<string, string> = identity) => {
  const env = { ...(process.env as Record<string, string>), ...extra }
  return new GitWriter(new LocalController(env), root, env)
}
const deps = (findingFor?: string): SetupDeps => ({
  scan: (paths) =>
    Promise.resolve(
      paths.includes(findingFor ?? '\0')
        ? [{ path: findingFor!, line: 1, rule: 'x', title: 'x', preview: 'x' } as never]
        : [],
    ),
  installHook: () => Promise.resolve({ status: 'ok' }),
})
const request = { branch: 'trunk', message: 'Erster Stand', gitignore: true, hook: true }

describe.skipIf(!gitAvailable && !isCI)('setup assistant with real Git', () => {
  it('creates the repository on the chosen branch with .gitignore and a first commit', async () => {
    const root = await tempDir('setup')
    await writeFiles(root, { 'site.yml': '- hosts: all\n' })
    const result = await setupRepository(writerIn(root), root, request, deps())
    expect(result).toMatchObject({ status: 'done', steps: ['init', 'gitignore', 'hook', 'commit'] })
    expect((await git(root, 'branch', '--show-current')).trim()).toBe('trunk')
    expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Erster Stand')
    expect((await git(root, 'ls-files')).split('\n')).toEqual(['.gitignore', 'site.yml', ''])
  })

  it('adds only the missing lines to an existing .gitignore and keeps ignored files out', async () => {
    const root = await tempDir('setup')
    await writeFiles(root, { '.gitignore': 'build/\n*.pyc', '.vault_pass': 'x', 'a.yml': 'a\n' })
    await setupRepository(writerIn(root), root, request, deps())
    const text = await readFile(join(root, '.gitignore'), 'utf8')
    expect(text.startsWith('build/\n*.pyc\n')).toBe(true)
    expect(text.match(/\*\.pyc/g)).toHaveLength(1)
    expect(text).toContain('.vault_pass*')
    expect(await git(root, 'ls-files')).not.toContain('.vault_pass')
  })

  it('stops before the first commit on a finding, and finishes when run again', async () => {
    const root = await tempDir('setup')
    await writeFiles(root, { 'leak.yml': 'x\n', 'ok.yml': 'y\n' })
    const stopped = await setupRepository(writerIn(root), root, request, deps('leak.yml'))
    expect(stopped).toMatchObject({ status: 'secrets', steps: ['init', 'gitignore', 'hook'] })
    await expect(git(root, 'rev-parse', 'HEAD')).rejects.toThrow()
    const done = await setupRepository(writerIn(root), root, request, deps())
    expect(done).toMatchObject({ status: 'done', steps: ['hook', 'commit'] })
  })

  it('reports what is done when a step fails (no identity)', async () => {
    const root = await tempDir('setup')
    await writeFiles(root, { 'a.yml': 'a\n' })
    const none = await mkdtemp(join(tmpdir(), 'pw-noconf-'))
    await writeFile(join(none, 'empty'), '')
    const writer = writerIn(root, {
      GIT_CONFIG_GLOBAL: join(none, 'empty'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'user.useConfigOnly',
      GIT_CONFIG_VALUE_0: 'true',
      GIT_AUTHOR_NAME: '',
      GIT_AUTHOR_EMAIL: '',
      GIT_COMMITTER_NAME: '',
      GIT_COMMITTER_EMAIL: '',
    })
    const result = await setupRepository(writer, root, request, deps())
    expect(result).toMatchObject({ status: 'failed', failed: 'commit', code: 'no-identity' })
    expect(result.steps).toEqual(['init', 'gitignore', 'hook'])
  })

  it('refuses bad branch names and leaves an existing repository alone', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    await expect(
      setupRepository(writerIn(root), root, { ...request, branch: 'bad name~' }, deps()),
    ).rejects.toBeInstanceOf(GitWriteInputError)
    const before = (await git(root, 'rev-parse', 'HEAD')).trim()
    const result = await setupRepository(writerIn(root), root, request, deps())
    expect(result).toMatchObject({ status: 'done', steps: ['gitignore', 'hook'] })
    expect((await git(root, 'rev-parse', 'HEAD')).trim()).toBe(before)
    expect(await setupInfo(writerIn(root), root)).toMatchObject({
      hasRepo: true,
      hasCommits: true,
      hasRemote: false,
    })
  })
})

describe.skipIf(!gitAvailable && !isCI)('connecting a remote with real Git', () => {
  const bareRepo = async () => {
    const bare = join(await mkdtemp(join(tmpdir(), 'pw-setup-bare-')), 'remote.git')
    await git(tmpdir(), 'init', '-q', '--bare', '-b', 'main', bare)
    return bare
  }

  it('uploads to an empty remote, sets the upstream and pull.rebase', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const bare = await bareRepo()
    expect(await checkRemote(writerIn(root), bare)).toEqual({ state: 'empty' })
    const result = await connectRemote(writerIn(root), {
      name: 'origin',
      url: bare,
      publish: true,
      pullRebase: true,
    })
    expect(result.published).toBe(true)
    expect((await git(root, 'rev-parse', '--abbrev-ref', 'main@{u}')).trim()).toBe('origin/main')
    expect((await git(root, 'config', '--local', 'pull.rebase')).trim()).toBe('true')
  })

  it('only connects a remote that has content and never writes to it', async () => {
    const other = await repoWith({ 'x.yml': 'x\n' })
    const bare = await bareRepo()
    await git(other, 'push', '-q', bare, 'main')
    const before = (await git(bare, 'rev-parse', 'main')).trim()
    const root = await repoWith({ 'a.yml': 'a\n' })
    expect(await checkRemote(writerIn(root), bare)).toEqual({ state: 'content' })
    const result = await connectRemote(writerIn(root), {
      name: 'origin',
      url: bare,
      publish: true,
      pullRebase: false,
    })
    expect(result.published).toBe(false)
    expect((await git(bare, 'rev-parse', 'main')).trim()).toBe(before)
    expect((await git(root, 'remote')).trim()).toBe('origin')
  })

  it('says an address is not reachable and refuses odd input', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const missing = join(await tempDir('nothing'), 'nope.git')
    expect(await checkRemote(writerIn(root), missing)).toMatchObject({ state: 'unreachable' })
    await expect(checkRemote(writerIn(root), '--upload-pack=x')).rejects.toBeInstanceOf(
      GitWriteInputError,
    )
    await expect(checkRemote(writerIn(root), 'ext::sh -c x')).rejects.toBeInstanceOf(
      GitWriteInputError,
    )
    await expect(
      connectRemote(writerIn(root), {
        name: '-x',
        url: missing,
        publish: false,
        pullRebase: false,
      }),
    ).rejects.toBeInstanceOf(GitWriteInputError)
  })

  it('does not show credentials of the address in its answer', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const result = await connectRemote(writerIn(root), {
      name: 'origin',
      url: 'https://user:tok' + 'en@example.invalid/x.git',
      publish: false,
      pullRebase: false,
    })
    expect(result.url).toBe('https://example.invalid/x.git')
  })
})
