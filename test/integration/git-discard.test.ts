import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addToGitignore, discardChanges, ignoreLine } from '../../src/main/git/discard'
import { GitWriter } from '../../src/main/git/writer'
import { LocalController } from '../../src/main/bridge/local-controller'
import { git, repoWith, tempDir, writeFiles } from './git-helpers'
import { hasCommand, isCI } from './helpers'

const gitAvailable = await hasCommand('git')

const writerIn = (root: string) => {
  const env = process.env as Record<string, string>
  return new GitWriter(new LocalController(env), root, env)
}

describe.skipIf(!gitAvailable && !isCI)('discardChanges with real Git', () => {
  it('restores changed, deleted and renamed files and trashes new ones', async () => {
    const root = await repoWith({
      'a.yml': 'a\n',
      'b.yml': 'b\n',
      'old.yml': 'o\n',
      'ü ö.yml': 'u\n',
    })
    await writeFile(join(root, 'a.yml'), 'changed\n')
    await rm(join(root, 'b.yml'))
    await git(root, 'mv', 'old.yml', 'renamed.yml')
    await writeFile(join(root, 'ü ö.yml'), 'changed\n')
    await writeFiles(root, { 'new.yml': 'n\n', 'staged.yml': 's\n' })
    await git(root, 'add', 'staged.yml')

    const trashed: string[] = []
    await discardChanges(
      writerIn(root),
      root,
      ['a.yml', 'b.yml', 'renamed.yml', 'old.yml', 'ü ö.yml', 'new.yml', 'staged.yml'],
      async (rel) => {
        trashed.push(rel)
        await rm(join(root, rel), { force: true })
      },
    )
    expect(await git(root, 'status', '--porcelain')).toBe('')
    expect(await readFile(join(root, 'a.yml'), 'utf8')).toBe('a\n')
    expect(await readFile(join(root, 'ü ö.yml'), 'utf8')).toBe('u\n')
    expect(await readFile(join(root, 'old.yml'), 'utf8')).toBe('o\n')
    expect(trashed.sort()).toEqual(['new.yml', 'renamed.yml', 'staged.yml'])
  })

  it('treats every file as new before the first commit', async () => {
    const root = await tempDir('fresh')
    await git(root, 'init', '-q', '-b', 'main')
    await writeFiles(root, { 'a.yml': 'a\n' })
    await git(root, 'add', 'a.yml')
    const trashed: string[] = []
    await discardChanges(writerIn(root), root, ['a.yml'], async (rel) => void trashed.push(rel))
    expect(trashed).toEqual(['a.yml'])
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('?? a.yml')
  })

  it('refuses paths outside the project and inside .git', async () => {
    const root = await repoWith({ 'a.yml': 'a\n' })
    const none = async () => undefined
    await expect(discardChanges(writerIn(root), root, ['../x'], none)).rejects.toThrow()
    await expect(discardChanges(writerIn(root), root, ['.git/config'], none)).rejects.toThrow()
  })
})

describe('.gitignore', () => {
  it('escapes and anchors the line', () => {
    expect(ignoreLine('a/b.yml')).toBe('/a/b.yml')
    expect(ignoreLine('#x')).toBe('/\\#x')
    expect(ignoreLine('a*b[1].txt')).toBe('/a\\*b\\[1\\].txt')
    expect(ignoreLine('x ')).toBe('/x\\ ')
  })

  it('appends once, keeps the line ending and creates the file', async () => {
    const root = await tempDir('ignore')
    await addToGitignore(root, 'secret.txt')
    await addToGitignore(root, 'secret.txt')
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe('/secret.txt\n')
    await writeFile(join(root, '.gitignore'), '*.retry\r\n.venv')
    await addToGitignore(root, 'x/y.log')
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe(
      '*.retry\r\n.venv\r\n/x/y.log\r\n',
    )
    await expect(addToGitignore(root, '../x')).rejects.toThrow()
  })
})
