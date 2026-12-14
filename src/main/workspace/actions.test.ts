import { mkdir, mkdtemp, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  copyEntry,
  createEntry,
  createRole,
  renameEntry,
  revealPath,
  trashEntry,
  WorkspaceError,
} from './actions'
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

describe('renameEntry into itself', () => {
  it('does not move a folder into its own subfolder', async () => {
    await mkdir(join(root, 'roles/web'), { recursive: true })
    await expect(renameEntry(root, 'roles', 'roles/web/roles')).rejects.toMatchObject({
      reason: 'invalid',
    })
    expect(await exists(join(root, 'roles/web'))).toBe(true)
  })
})

describe('copyEntry', () => {
  it('copies a file and keeps the original', async () => {
    await copyEntry(root, 'site.yml', 'site copy.yml')
    expect(await readFile(join(root, 'site copy.yml'), 'utf8')).toBe('old content')
    expect(await readFile(join(root, 'site.yml'), 'utf8')).toBe('old content')
  })

  it('copies a folder with everything in it, but not a .git folder', async () => {
    await mkdir(join(root, 'roles/web/tasks'), { recursive: true })
    await mkdir(join(root, 'roles/web/.git'), { recursive: true })
    await writeFile(join(root, 'roles/web/tasks/main.yml'), 'tasks')
    await writeFile(join(root, 'roles/web/.git/HEAD'), 'ref')
    await copyEntry(root, 'roles/web', 'roles/web2')
    expect(await readFile(join(root, 'roles/web2/tasks/main.yml'), 'utf8')).toBe('tasks')
    expect(await exists(join(root, 'roles/web2/.git'))).toBe(false)
  })

  it('never overwrites, needs the source and the target folder, and refuses a copy into itself', async () => {
    await expect(copyEntry(root, 'site.yml', 'roles')).rejects.toMatchObject({ reason: 'exists' })
    await expect(copyEntry(root, 'gone.yml', 'x.yml')).rejects.toMatchObject({
      reason: 'not-found',
    })
    await expect(copyEntry(root, 'site.yml', 'nodir/x.yml')).rejects.toMatchObject({
      reason: 'not-found',
    })
    await expect(copyEntry(root, 'roles', 'roles/inner')).rejects.toMatchObject({
      reason: 'invalid',
    })
  })

  it('does not copy out of the project or from .git', async () => {
    await expect(copyEntry(root, '../x', 'y')).rejects.toBeInstanceOf(UnsafePathError)
    await expect(copyEntry(root, 'site.yml', '.git/x')).rejects.toBeInstanceOf(UnsafePathError)
  })
})

describe('createRole', () => {
  it('creates the folders and the starter files of a role', async () => {
    await createRole(root, 'roles', 'web_server')
    for (const folder of ['tasks', 'handlers', 'defaults', 'vars', 'meta', 'files', 'templates'])
      expect((await stat(join(root, 'roles/web_server', folder))).isDirectory()).toBe(true)
    expect(await readFile(join(root, 'roles/web_server/tasks/main.yml'), 'utf8')).toMatch(/^---\n/)
    expect(await readFile(join(root, 'roles/web_server/README.md'), 'utf8')).toContain('web_server')
  })

  it('works in a folder named roles anywhere in the project', async () => {
    await mkdir(join(root, 'collections/x/roles'), { recursive: true })
    await createRole(root, 'collections/x/roles', 'db')
    expect(await exists(join(root, 'collections/x/roles/db/tasks/main.yml'))).toBe(true)
  })

  it('makes the folder roles itself when the project has none', async () => {
    const bare = join(base, 'bare')
    await mkdir(bare)
    await createRole(bare, 'roles', 'web')
    expect(await exists(join(bare, 'roles/web/tasks/main.yml'))).toBe(true)
  })

  it('refuses a name that is no role name, an existing role, and a folder not named roles', async () => {
    for (const name of ['Web', 'a-b', 'a b', '1abc', '', '../x', 'a/b'])
      await expect(createRole(root, 'roles', name)).rejects.toMatchObject({ reason: 'invalid' })
    await createRole(root, 'roles', 'web')
    await expect(createRole(root, 'roles', 'web')).rejects.toMatchObject({ reason: 'exists' })
    await mkdir(join(root, 'playbooks'))
    await expect(createRole(root, 'playbooks', 'web')).rejects.toMatchObject({
      reason: 'invalid',
    })
    await expect(createRole(root, 'nope/roles', 'web')).rejects.toMatchObject({
      reason: 'not-found',
    })
  })
})
