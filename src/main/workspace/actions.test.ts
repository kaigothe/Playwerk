import { mkdir, mkdtemp, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createEntry, renameEntry, revealPath, trashEntry, WorkspaceError } from './actions'
import { UnsafePathError } from './safe-path'

let base: string
let root: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'playwerk-actions-'))
  root = join(base, 'project')
  await mkdir(join(root, 'roles'), { recursive: true })
  await writeFile(join(root, 'site.yml'), 'old content')
})

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

describe('createEntry', () => {
  it('creates an empty file', async () => {
    await createEntry(root, 'new.yml', 'file')
    expect(await readFile(join(root, 'new.yml'), 'utf8')).toBe('')
  })

  it('creates a folder, and missing folders on the way for a file', async () => {
    await createEntry(root, 'roles/web', 'directory')
    expect((await stat(join(root, 'roles/web'))).isDirectory()).toBe(true)
    await createEntry(root, 'roles/db/tasks/main.yml', 'file')
    expect(await exists(join(root, 'roles/db/tasks/main.yml'))).toBe(true)
  })

  it('never overwrites what is there', async () => {
    await expect(createEntry(root, 'site.yml', 'file')).rejects.toMatchObject({ reason: 'exists' })
    await expect(createEntry(root, 'roles', 'directory')).rejects.toBeInstanceOf(WorkspaceError)
    expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe('old content')
  })

  it.each([
    ['../outside.yml', 'outside'],
    ['/tmp/x.yml', 'absolute'],
    ['.git/hooks/pre-commit', 'protected'],
    ['.git', 'protected'],
    ['', 'empty'],
  ])('refuses %j (%s)', async (path, reason) => {
    await expect(createEntry(root, path, 'file')).rejects.toMatchObject({ reason })
    expect(await readdir(base)).toEqual(['project'])
  })

  it('refuses to create through a link that leads out of the project', async () => {
    await mkdir(join(base, 'outside'))
    await symlink(join(base, 'outside'), join(root, 'escape'))
    await expect(createEntry(root, 'escape/evil.yml', 'file')).rejects.toMatchObject({
      reason: 'outside',
    })
    expect(await readdir(join(base, 'outside'))).toEqual([])
  })
})

describe('renameEntry', () => {
  it('renames and moves within the project', async () => {
    await renameEntry(root, 'site.yml', 'main.yml')
    expect(await exists(join(root, 'site.yml'))).toBe(false)
    expect(await readFile(join(root, 'main.yml'), 'utf8')).toBe('old content')

    await renameEntry(root, 'main.yml', 'roles/main.yml')
    expect(await exists(join(root, 'roles/main.yml'))).toBe(true)
  })

  it('refuses an existing target and a missing source or folder', async () => {
    await writeFile(join(root, 'other.yml'), 'x')
    await expect(renameEntry(root, 'site.yml', 'other.yml')).rejects.toMatchObject({
      reason: 'exists',
    })
    await expect(renameEntry(root, 'missing.yml', 'x.yml')).rejects.toMatchObject({
      reason: 'not-found',
    })
    await expect(renameEntry(root, 'site.yml', 'no/such/dir/site.yml')).rejects.toMatchObject({
      reason: 'not-found',
    })
    expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe('old content')
  })

  it.each([
    ['site.yml', '../escaped.yml', 'outside'],
    ['../etc', 'x', 'outside'],
    ['.git', 'moved', 'protected'],
    ['site.yml', '.git/site.yml', 'protected'],
  ])('refuses %j → %j (%s)', async (from, to, reason) => {
    await expect(renameEntry(root, from, to)).rejects.toMatchObject({ reason })
  })
})

describe('trashEntry', () => {
  it('hands the absolute path to the trash', async () => {
    const trash = vi.fn().mockResolvedValue(undefined)
    await trashEntry(root, 'site.yml', trash)
    expect(trash).toHaveBeenCalledWith(join(root, 'site.yml'))
  })

  it('does not trash what does not exist, the project itself, or .git', async () => {
    const trash = vi.fn()
    await expect(trashEntry(root, 'missing.yml', trash)).rejects.toMatchObject({
      reason: 'not-found',
    })
    await expect(trashEntry(root, '', trash)).rejects.toBeInstanceOf(UnsafePathError)
    await expect(trashEntry(root, '.git', trash)).rejects.toBeInstanceOf(UnsafePathError)
    await expect(trashEntry(root, '../project', trash)).rejects.toBeInstanceOf(UnsafePathError)
    expect(trash).not.toHaveBeenCalled()
  })
})

describe('revealPath', () => {
  it('returns the absolute path of an entry, or of the project for an empty path', async () => {
    expect(await revealPath(root, 'site.yml')).toBe(join(root, 'site.yml'))
    expect(await revealPath(root, '')).toBe(root)
  })

  it('refuses missing entries and paths outside', async () => {
    await expect(revealPath(root, 'nope')).rejects.toMatchObject({ reason: 'not-found' })
    await expect(revealPath(root, '..')).rejects.toBeInstanceOf(UnsafePathError)
  })
})
