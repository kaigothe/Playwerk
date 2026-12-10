import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkspaceError, writeGeneratedRole } from '../../src/main/workspace/actions'

let root: string
afterEach(() => rm(root, { recursive: true, force: true }))

describe('writeGeneratedRole', () => {
  it('writes the files, creates roles/ when missing and never overwrites a role', async () => {
    root = await mkdtemp(join(tmpdir(), 'pw-role-'))
    const files = [{ path: 'roles/demo/tasks/main.yml', content: '---\n' }]
    expect(await writeGeneratedRole(root, 'demo', files)).toEqual(['roles/demo/tasks/main.yml'])
    expect(await readFile(join(root, 'roles/demo/tasks/main.yml'), 'utf8')).toBe('---\n')
    await expect(writeGeneratedRole(root, 'demo', files)).rejects.toBeInstanceOf(WorkspaceError)
  })

  it('refuses a path outside the role and an invalid name', async () => {
    root = await mkdtemp(join(tmpdir(), 'pw-role-'))
    await mkdir(join(root, 'roles'))
    await writeFile(join(root, 'keep.txt'), 'x')
    await expect(
      writeGeneratedRole(root, 'demo', [{ path: 'roles/other/x.yml', content: '' }]),
    ).rejects.toBeInstanceOf(WorkspaceError)
    await expect(
      writeGeneratedRole(root, '../evil', [{ path: 'roles/../evil/x', content: '' }]),
    ).rejects.toBeInstanceOf(WorkspaceError)
  })
})
