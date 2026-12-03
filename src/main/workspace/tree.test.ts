import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_ENTRIES_PER_DIRECTORY } from '@shared/workspace'
import { listDirectory } from './tree'

const fixture = resolve(import.meta.dirname, '../../../test/fixtures/projekt-basis')

describe('listDirectory', () => {
  it('lists the project folder: folders first, sorted, with Ansible kinds', async () => {
    const { dir, entries, truncated } = await listDirectory(fixture, '')
    expect(dir).toBe('')
    expect(truncated).toBe(false)

    const folders = entries.filter((entry) => entry.isDirectory).map((entry) => entry.name)
    const files = entries.filter((entry) => !entry.isDirectory).map((entry) => entry.name)
    expect(entries.map((entry) => entry.name)).toEqual([...folders, ...files])
    expect(folders).toEqual(['inventory', 'playbooks', 'roles'])
    expect(entries.find((entry) => entry.name === 'ansible.cfg')).toMatchObject({
      kind: 'config',
      path: 'ansible.cfg',
    })
  })

  it('knows roles, playbooks, inventory files, templates and vault files', async () => {
    const kinds = async (dir: string) =>
      Object.fromEntries((await listDirectory(fixture, dir)).entries.map((e) => [e.path, e.kind]))

    expect(await kinds('roles')).toMatchObject({
      'roles/common': 'role',
      'roles/webserver': 'role',
    })
    expect(await kinds('playbooks')).toEqual({
      'playbooks/events.yml': 'playbook',
      'playbooks/langsam.yml': 'playbook',
      'playbooks/ping.yml': 'playbook',
      'playbooks/site.yml': 'playbook',
      'playbooks/vault-demo.yml': 'playbook',
    })
    expect(await kinds('inventory')).toMatchObject({
      'inventory/hosts.yml': 'inventory',
      'inventory/hosts.ini': 'inventory',
      'inventory/group_vars': 'directory',
    })
    expect(await kinds('inventory/group_vars/prod')).toMatchObject({
      'inventory/group_vars/prod/vault.yml': 'vault',
      'inventory/group_vars/prod/main.yml': 'inventory',
    })
    expect(await kinds('roles/webserver/templates')).toMatchObject({
      'roles/webserver/templates/site.conf.j2': 'template',
    })
  })

  it('leaves out .git, node_modules and .venv, but shows other dot entries', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playwerk-tree-'))
    for (const name of ['.git', 'node_modules', '.venv', '.github', 'src'])
      await mkdir(join(root, name))
    await writeFile(join(root, '.gitignore'), '')
    const names = (await listDirectory(root, '')).entries.map((entry) => entry.name)
    expect(names).toEqual(['.github', 'src', '.gitignore'])
  })

  it('shows a symbolic link as a link and does not follow it out of the project', async () => {
    const base = await mkdtemp(join(tmpdir(), 'playwerk-tree-'))
    const root = join(base, 'project')
    await mkdir(root)
    await mkdir(join(base, 'outside'))
    await writeFile(join(base, 'outside', 'secret.txt'), 'x')
    await symlink(join(base, 'outside'), join(root, 'escape'))

    const { entries } = await listDirectory(root, '')
    expect(entries).toEqual([
      expect.objectContaining({ name: 'escape', isSymlink: true, isDirectory: false }),
    ])
    await expect(listDirectory(root, 'escape')).rejects.toMatchObject({ reason: 'outside' })
  })

  it('refuses paths outside the project', async () => {
    await expect(listDirectory(fixture, '..')).rejects.toMatchObject({ reason: 'outside' })
    await expect(listDirectory(fixture, '/etc')).rejects.toMatchObject({ reason: 'absolute' })
  })

  it('fails for a folder that does not exist, and for a file', async () => {
    await expect(listDirectory(fixture, 'nope')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(listDirectory(fixture, 'ansible.cfg')).rejects.toMatchObject({ code: 'ENOTDIR' })
  })

  it('sorts numbers naturally and ignores case', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playwerk-tree-'))
    for (const name of ['file10.yml', 'file2.yml', 'File1.yml', 'b.yml', 'A.yml']) {
      await writeFile(join(root, name), '')
    }
    expect((await listDirectory(root, '')).entries.map((entry) => entry.name)).toEqual([
      'A.yml',
      'b.yml',
      'File1.yml',
      'file2.yml',
      'file10.yml',
    ])
  })

  it('shows at most MAX_ENTRIES_PER_DIRECTORY entries and says so', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playwerk-tree-'))
    await Promise.all(
      Array.from({ length: MAX_ENTRIES_PER_DIRECTORY + 3 }, (_, i) =>
        writeFile(join(root, `f${i}.txt`), ''),
      ),
    )
    const listing = await listDirectory(root, '')
    expect(listing.entries).toHaveLength(MAX_ENTRIES_PER_DIRECTORY)
    expect(listing.truncated).toBe(true)
  })
})
