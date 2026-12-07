import { chmod, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commitFiles, commitMessage, undoLastCommit } from '../../src/main/git/committer'
import { GitCommandError, GitWriteInputError, GitWriter } from '../../src/main/git/writer'
import { LocalController } from '../../src/main/bridge/local-controller'
import { git, repoWith, tempDir, writeFiles } from './git-helpers'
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
const request = (paths: string[], subject = 'Change', body = '', amend = false) => ({
  paths,
  subject,
  body,
  amend,
})

describe('commitMessage', () => {
  it('joins subject and body', () => {
    expect(commitMessage(' Fix ', '')).toBe('Fix\n')
    expect(commitMessage('Fix', '\nWhy\n\nbecause\n\n')).toBe('Fix\n\nWhy\n\nbecause\n')
  })
})

describe.skipIf(!gitAvailable && !isCI)('commitFiles with real Git', () => {
  it('commits only the chosen files and leaves what is staged for others', async () => {
    const root = await repoWith({
      'a.yml': 'a\n',
      'b.yml': 'b\n',
      'gone.yml': 'g\n',
      'old.yml': 'o\n',
      'c.yml': 'c\n',
    })
    await writeFile(join(root, 'a.yml'), 'a2\n')
    await writeFile(join(root, 'b.yml'), 'b2\n')
    await rm(join(root, 'gone.yml'))
    await git(root, 'mv', 'old.yml', 'new name.yml')
    await writeFiles(root, { 'neu.yml': 'n\n', 'ü.yml': 'u\n' })
    await writeFile(join(root, 'c.yml'), 'c2\n')
    await git(root, 'add', 'c.yml') // prepared by the user for another commit

    const sha = await commitFiles(
      writerIn(root),
      request(
        ['a.yml', 'gone.yml', 'old.yml', 'new name.yml', 'neu.yml', 'ü.yml'],
        'Teil eins',
        'Warum\n',
      ),
    )
    expect(sha).toMatch(/^[0-9a-f]{40}$/)
    const files = (await git(root, 'show', '--name-status', '--format=%s%n%b', '-M', 'HEAD'))
      .trim()
      .split('\n')
    expect(files[0]).toBe('Teil eins')
    expect(files.join('\n')).toContain('Warum')
    expect(files.join('\n')).toMatch(/D\tgone\.yml/)
    expect(files.join('\n')).toMatch(/R\d+\told\.yml\tnew name\.yml/)
    expect(files.join('\n')).not.toContain('b.yml')
    const status = (await git(root, 'status', '--porcelain')).split('\n').filter(Boolean)
    expect(status).toContain(' M b.yml')
    expect(status).toContain('M  c.yml') // still staged, not committed
  })

  it('makes the first commit of a repository', async () => {
    const root = await tempDir('first')
    await git(root, 'init', '-q', '-b', 'main')
    await writeFiles(root, { 'a.yml': 'a\n', 'b.yml': 'b\n' })
    await commitFiles(writerIn(root), request(['a.yml'], 'Start'))
    expect((await git(root, 'log', '--format=%s')).trim()).toBe('Start')
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('?? b.yml')
  })

  it('shows what a refusing hook said', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const hook = join(root, '.git', 'hooks', 'pre-commit')
    await writeFile(hook, '#!/bin/sh\necho "secret found in a.yml" >&2\nexit 1\n')
    await chmod(hook, 0o755)
    await writeFile(join(root, 'a.yml'), 'x\n')
    const error = await commitFiles(writerIn(root), request(['a.yml'])).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GitCommandError)
    expect((error as GitCommandError).code).toBe('hook')
    expect((error as GitCommandError).message).toContain('secret found in a.yml')
  })

  it('refuses bad input', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const writer = writerIn(root)
    await expect(commitFiles(writer, request(['a.yml'], '  '))).rejects.toBeInstanceOf(
      GitWriteInputError,
    )
    await expect(commitFiles(writer, request(['a.yml'], 'two\nlines'))).rejects.toBeInstanceOf(
      GitWriteInputError,
    )
    await expect(commitFiles(writer, request([]))).rejects.toBeInstanceOf(GitWriteInputError)
    await expect(commitFiles(writer, request(['.git/config']))).rejects.toBeInstanceOf(
      GitWriteInputError,
    )
    await expect(commitFiles(writer, request(['../x']))).rejects.toThrow()
  })

  it('amends and undoes only while the commit is not pushed', async () => {
    const bare = await tempDir('bare')
    await git(bare, 'init', '-q', '--bare', '-b', 'main')
    const root = await repoWith({ 'a.yml': 'a\n' })
    await git(root, 'remote', 'add', 'origin', bare)
    await git(root, 'push', '-q', '-u', 'origin', 'main')
    const writer = writerIn(root)

    await writeFile(join(root, 'a.yml'), 'a2\n')
    await commitFiles(writer, request(['a.yml'], 'Erster Versuch'))
    await writeFile(join(root, 'a.yml'), 'a3\n')
    await commitFiles(writer, request(['a.yml'], 'Besser', '', true))
    expect((await git(root, 'log', '--format=%s')).trim().split('\n')).toEqual(['Besser', 'init'])
    // A message-only amend.
    await commitFiles(writer, request([], 'Nur die Nachricht', '', true))
    expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Nur die Nachricht')

    await undoLastCommit(writer)
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('M  a.yml')
    expect((await git(root, 'log', '--format=%s')).trim()).toBe('init')

    // Pushed: neither amend nor undo.
    await commitFiles(writer, request(['a.yml'], 'Wird gepusht'))
    await git(root, 'push', '-q')
    await expect(commitFiles(writer, request([], 'x', '', true))).rejects.toBeInstanceOf(
      GitWriteInputError,
    )
    await expect(undoLastCommit(writer)).rejects.toBeInstanceOf(GitWriteInputError)
  })

  it('undoes the first commit of a repository', async () => {
    const root = await tempDir('first')
    await git(root, 'init', '-q', '-b', 'main')
    await writeFiles(root, { 'a.yml': 'a\n' })
    const writer = writerIn(root)
    await commitFiles(writer, request(['a.yml'], 'Start'))
    await undoLastCommit(writer)
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('A  a.yml')
  })
})
