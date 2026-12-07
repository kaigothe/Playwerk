import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { listPaths } from './paths'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'playwerk-paths-'))
  for (const dir of ['roles/web/tasks', 'inventory', '.git/objects', 'node_modules/x', '.venv/lib'])
    await mkdir(join(root, dir), { recursive: true })
  for (const file of [
    'site.yml',
    'ansible.cfg',
    'roles/web/tasks/main.yml',
    'inventory/hosts.ini',
    '.git/HEAD',
    'node_modules/x/index.js',
    '.venv/lib/a.py',
    '.gitignore',
  ])
    await writeFile(join(root, file), '')
})

describe('listPaths', () => {
  it('lists the files of the project, also hidden ones like .gitignore, but not what is in .git, node_modules or .venv', async () => {
    expect(await listPaths(root)).toEqual([
      '.gitignore',
      'ansible.cfg',
      'site.yml',
      'inventory/hosts.ini',
      'roles/web/tasks/main.yml',
    ])
  })

  it('does not follow a link to a folder', async () => {
    await symlink(join(root, 'roles'), join(root, 'link'))
    expect(await listPaths(root)).not.toContain('link/web/tasks/main.yml')
  })

  it('cuts a long list, keeping the files of the upper levels', async () => {
    const found = await listPaths(root, 4)
    expect(found).toHaveLength(4)
    expect(found).not.toContain('roles/web/tasks/main.yml')
  })
})
