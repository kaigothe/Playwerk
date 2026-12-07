import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GitInputError, GitReader } from '../../src/main/git/reader'
import { LocalController } from '../../src/main/bridge/local-controller'
import { git, repoWith, tempDir, writeFiles } from './git-helpers'
import { hasCommand, isCI } from './helpers'

const gitAvailable = await hasCommand('git')
const controller = new LocalController(process.env as Record<string, string>)
const reader = (folder: string) => new GitReader(controller, folder)

describe.skipIf(!gitAvailable && !isCI)('GitReader with real Git', () => {
  it('lists changes: umlauts, spaces, rename, new and deleted files, binary diff', async () => {
    const root = await repoWith({
      'a b.yml': 'x\n',
      'ü.yml': 'y\n',
      'old.yml': 'o\n',
      'gone.yml': 'g\n',
    })
    await writeFiles(root, { 'a b.yml': 'x2\n', 'neu/ä.yml': 'n\n' })
    await rm(join(root, 'gone.yml'))
    await git(root, 'mv', 'old.yml', 'renamed.yml')
    await writeFile(join(root, 'bild.bin'), Buffer.from([0, 1, 2, 0, 255]))

    const result = await reader(root).changes()
    if (result.status !== 'ok') throw new Error('no repo')
    const byPath = Object.fromEntries(result.changes.map((c) => [c.path, c]))
    expect(byPath['a b.yml']).toMatchObject({ kind: 'modified', unstaged: true })
    expect(byPath['gone.yml']).toMatchObject({ kind: 'deleted' })
    expect(byPath['neu/ä.yml']).toMatchObject({ kind: 'untracked' })
    expect(byPath['renamed.yml']).toMatchObject({
      kind: 'renamed',
      oldPath: 'old.yml',
      staged: true,
    })

    const modified = await reader(root).diff('a b.yml')
    expect(modified).toMatchObject({
      status: 'ok',
      diff: { status: 'text', additions: 1, deletions: 1 },
    })
    const fresh = await reader(root).diff('neu/ä.yml')
    expect(fresh).toMatchObject({ diff: { status: 'text', additions: 1, deletions: 0 } })
    const binary = await reader(root).diff('bild.bin')
    expect(binary).toMatchObject({ diff: { status: 'binary' } })
    const removed = await reader(root).diff('gone.yml')
    expect(removed).toMatchObject({ diff: { status: 'text', deletions: 1 } })
  })

  it('reads a mode change and a missing final newline', async () => {
    const root = await repoWith({ 'run.sh': 'echo\n', 't.txt': 'a\n' })
    await chmod(join(root, 'run.sh'), 0o755)
    await writeFile(join(root, 't.txt'), 'a\nb')
    const mode = await reader(root).diff('run.sh')
    if (process.platform !== 'win32') {
      expect(mode).toMatchObject({
        diff: { status: 'text', mode: { from: '100644', to: '100755' } },
      })
    }
    const text = await reader(root).diff('t.txt')
    if (text.status !== 'ok' || text.diff.status !== 'text') throw new Error('no text diff')
    expect(text.diff.hunks[0]!.lines.some((line) => line.noNewline)).toBe(true)
  })

  it('does not load a diff over the limits', async () => {
    const root = await repoWith({ 'big.txt': 'x\n' })
    await writeFile(join(root, 'big.txt'), 'zeile\n'.repeat(6000))
    expect(await reader(root).diff('big.txt')).toMatchObject({ diff: { status: 'too-large' } })
    await writeFile(join(root, 'huge.txt'), 'y'.repeat(2 * 1024 * 1024))
    expect(await reader(root).diff('huge.txt')).toMatchObject({ diff: { status: 'too-large' } })
  })

  it('works in a repository without a commit', async () => {
    const root = await tempDir('fresh')
    await git(root, 'init', '-q', '-b', 'main')
    await writeFiles(root, { 'a.yml': 'a\n', 'b.yml': 'b\n' })
    await git(root, 'add', 'a.yml')
    const result = await reader(root).changes()
    if (result.status !== 'ok') throw new Error('no repo')
    expect(result.changes.map((c) => [c.path, c.kind])).toEqual([
      ['a.yml', 'added'],
      ['b.yml', 'untracked'],
    ])
    expect(await reader(root).diff('a.yml')).toMatchObject({
      diff: { status: 'text', additions: 1 },
    })
    expect(await reader(root).log()).toEqual({
      status: 'ok',
      commits: [],
      hasMore: false,
      hasUpstream: false,
    })
  })

  it('reports no repository, and refuses paths outside the project and bad ids', async () => {
    const folder = await tempDir('plain')
    expect(await reader(folder).changes()).toEqual({ status: 'no-repo' })
    expect(await reader(folder).overview()).toEqual({ status: 'no-repo' })
    const root = await repoWith({ 'a.yml': 'a\n' })
    await expect(reader(root).diff('../x')).rejects.toThrow()
    await expect(reader(root).commitFiles('--output=x')).rejects.toBeInstanceOf(GitInputError)
  })

  it('pages through the history and shows the files and the diff of a commit', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    for (let i = 1; i <= 104; i++) {
      await writeFile(join(root, 'a.yml'), `v${i}\n`)
      await git(root, 'commit', '-q', '-am', `Änderung ${i}`)
    }
    const first = await reader(root).log()
    if (first.status !== 'ok') throw new Error('no repo')
    expect(first.commits).toHaveLength(100)
    expect(first.hasMore).toBe(true)
    expect(first.commits[0]).toMatchObject({ subject: 'Änderung 104', author: 'Test' })
    expect(first.commits[0]!.refs).toContain('main')
    const second = await reader(root).log(100)
    if (second.status !== 'ok') throw new Error('no repo')
    expect(second.commits.map((c) => c.subject)).toEqual([
      'Änderung 4',
      'Änderung 3',
      'Änderung 2',
      'Änderung 1',
      'init',
    ])
    expect(second.hasMore).toBe(false)

    const root1 = second.commits[4]!.sha // the first commit has no parent
    expect(await reader(root).commitFiles(root1)).toEqual({
      status: 'ok',
      files: [{ path: 'a.yml', kind: 'added' }],
      additions: 1,
      deletions: 0,
    })
    expect(await reader(root).commitDiff(first.commits[0]!.sha, 'a.yml')).toMatchObject({
      diff: { status: 'text', additions: 1, deletions: 1 },
    })
  })

  it('filters the history by text, author and the start of a commit id', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    await writeFile(join(root, 'a.yml'), 'b\n')
    await git(root, '-c', 'user.name=Anna Ä', 'commit', '-q', '-am', 'Ändere Port [8080]')
    await writeFile(join(root, 'a.yml'), 'c\n')
    await git(root, 'commit', '-q', '-am', 'Anderes')
    const subjects = async (filter: { text?: string; author?: string }) => {
      const page = await reader(root).log(0, 100, filter)
      if (page.status !== 'ok') throw new Error('no repo')
      return page.commits.map((commit) => commit.subject)
    }
    // Plain text: brackets are no pattern, case does not matter.
    expect(await subjects({ text: '[8080]' })).toEqual(['Ändere Port [8080]'])
    expect(await subjects({ text: 'anderes' })).toEqual(['Anderes'])
    expect(await subjects({ author: 'anna' })).toEqual(['Ändere Port [8080]'])
    expect(await subjects({ text: 'nichts', author: 'anna' })).toEqual([])
    const all = await reader(root).log()
    if (all.status !== 'ok') throw new Error('no repo')
    const init = all.commits[2]!
    expect(await subjects({ text: init.sha.slice(0, 8) })).toEqual(['init'])
    // An option-looking filter is only text.
    expect(await subjects({ text: '--all' })).toEqual([])
  })

  it('shows a rename and a merge commit against the first parent', async () => {
    const root = await repoWith({ 'a.yml': 'line\n'.repeat(10) })
    await git(root, 'switch', '-q', '-c', 'side')
    await writeFiles(root, { 'side.yml': 's\n' })
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'side')
    await git(root, 'switch', '-q', 'main')
    await git(root, 'mv', 'a.yml', 'b.yml')
    await git(root, 'commit', '-q', '-m', 'rename')
    await git(root, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
    const log = await reader(root).log()
    if (log.status !== 'ok') throw new Error('no repo')
    const [merge, rename_] = [log.commits[0]!, log.commits[1]!]
    expect(merge.parents).toHaveLength(2)
    expect(await reader(root).commitFiles(rename_.sha)).toMatchObject({
      status: 'ok',
      files: [{ path: 'b.yml', kind: 'renamed', oldPath: 'a.yml' }],
    })
    const files = await reader(root).commitFiles(merge.sha)
    expect(files).toMatchObject({ status: 'ok', files: [{ path: 'side.yml', kind: 'added' }] })
  })

  it('knows branches, upstream, ahead/behind, remotes without credentials and stashes', async () => {
    const remote = await tempDir('bare')
    await git(remote, 'init', '-q', '--bare', '-b', 'main')
    const root = await repoWith({ 'a.yml': 'a\n' })
    await git(root, 'remote', 'add', 'origin', remote)
    await git(root, 'push', '-q', '-u', 'origin', 'main')
    await writeFile(join(root, 'a.yml'), 'b\n')
    await git(root, 'commit', '-q', '-am', 'local only')
    await git(root, 'branch', 'feature')
    await writeFile(join(root, 'a.yml'), 'c\n')
    await git(root, 'stash', 'push', '-q', '-m', 'parked')

    const overview = await reader(root).overview()
    if (overview.status !== 'ok') throw new Error('no repo')
    const main = overview.branches.find((b) => b.name === 'main')!
    expect(main).toMatchObject({
      current: true,
      upstream: 'origin/main',
      ahead: 1,
      behind: 0,
      remote: false,
    })
    expect(overview.branches.find((b) => b.name === 'feature')).toMatchObject({ current: false })
    expect(overview.branches.find((b) => b.name === 'origin/main')).toMatchObject({ remote: true })
    expect(overview.remotes).toEqual([{ name: 'origin', fetchUrl: remote, pushUrl: remote }])
    expect(overview.stashes[0]).toMatchObject({ ref: 'stash@{0}' })
    expect(overview.stashes[0]!.message).toContain('parked')

    const log = await reader(root).log()
    if (log.status !== 'ok') throw new Error('no repo')
    expect(log.hasUpstream).toBe(true)
    expect(log.commits.map((c) => [c.subject, c.unpushed])).toEqual([
      ['local only', true],
      ['init', false],
    ])
  })

  it('works with the project as a subfolder of the repository', async () => {
    const root = await repoWith({ 'infra/a.yml': 'a\n', 'other/b.yml': 'b\n' })
    await mkdir(join(root, 'infra', 'sub'), { recursive: true })
    await writeFiles(root, { 'infra/a.yml': 'a2\n', 'other/b.yml': 'b2\n' })
    await rename(join(root, 'infra'), join(root, 'infra'))
    const result = await reader(join(root, 'infra')).changes()
    if (result.status !== 'ok') throw new Error('no repo')
    expect(result.changes.map((c) => c.path)).toEqual(['a.yml'])
    expect(await reader(join(root, 'infra')).diff('a.yml')).toMatchObject({
      diff: { status: 'text', additions: 1 },
    })
  })
})
