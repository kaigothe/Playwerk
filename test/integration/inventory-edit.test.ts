import { cp, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { InventoryChange, InventoryResult } from '../../src/shared/inventory'
import { LocalController } from '../../src/main/bridge/local-controller'
import { InventoryEditor } from '../../src/main/inventory/editor'
import { InventoryService } from '../../src/main/inventory/service'
import { SecretStore, type SafeStorage } from '../../src/main/vault/secret-store'
import { VaultService } from '../../src/main/vault/service'
import { fixtureProject, hasCommand, isCI, repoRoot } from './helpers'

const available = await hasCommand('ansible-inventory')
const env = process.env as Record<string, string>
const controller = new LocalController(env)
const noKeychain: SafeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: () => Buffer.alloc(0),
  decryptString: () => '',
}

describe.skipIf(!available && !isCI)('changing the inventory', () => {
  let root: string
  let inventory: InventoryService
  let editor: InventoryEditor

  beforeEach(async () => {
    // A copy: these tests write to the inventory.
    root = join(await mkdtemp(join(tmpdir(), 'playwerk-inv-edit-')), 'project')
    await cp(fixtureProject, root, { recursive: true })
    const password = (await readFile(join(fixtureProject, '.vault-pass-test'), 'utf8')).trim()
    const store = new SecretStore(join(root, '..', 'secrets.json'), noKeychain)
    await store.set(root, 'default', password, false)
    const vault = new VaultService({
      getRoot: () => Promise.resolve(root),
      projectVaultIds: () => Promise.resolve([]),
      store,
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      clientProgram: join(repoRoot, 'resources/ansible/vault-client.py'),
    })
    inventory = new InventoryService({
      getRoot: () => Promise.resolve(root),
      configuredInventory: () => Promise.resolve(undefined),
      usualInventories: () => Promise.resolve([]),
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vaultSession: () => vault.session(),
    })
    editor = new InventoryEditor({ getRoot: () => Promise.resolve(root), inventory })
  })

  const source = 'inventory/hosts.yml'
  const model = async () => {
    const result: InventoryResult = await inventory.load(source)
    if (result.status !== 'ok') throw new Error(JSON.stringify(result))
    return result.model
  }
  const apply = async (change: InventoryChange) => {
    const applied = await editor.apply(source, change)
    if (applied.status !== 'ok') throw new Error(JSON.stringify(applied))
    return applied
  }

  it('shows only the new lines before anything is written', async () => {
    const before = await readFile(join(root, source), 'utf8')
    const preview = await editor.preview(source, {
      type: 'saveHost',
      name: 'dev-app-01',
      groups: ['dev'],
      vars: { ansible_host: '10.0.0.9' },
      varsIn: 'inventory',
    })
    if (preview.status !== 'ok') throw new Error(JSON.stringify(preview))
    const added = preview.files[0]!.lines.filter((line) => line?.kind === 'add').map(
      (line) => line!.text,
    )
    expect(added).toEqual(['        dev-app-01:', '          ansible_host: 10.0.0.9'])
    expect(preview.files[0]!.lines.some((line) => line?.kind === 'del')).toBe(false)
    expect(await readFile(join(root, source), 'utf8')).toBe(before)
  })

  it('a new host is found in its group, with the values Ansible reports', async () => {
    await apply({
      type: 'saveHost',
      name: 'dev-app-01',
      groups: ['dev', 'webservers'],
      vars: { ansible_host: '10.0.0.9', ansible_user: 'deploy', ansible_port: '2222' },
      varsIn: 'inventory',
    })
    const { groups, hosts } = await model()
    expect(groups['dev']!.hosts).toContain('dev-app-01')
    expect(groups['webservers']!.hosts).toContain('dev-app-01')
    expect(hosts['dev-app-01']!.vars).toMatchObject({
      ansible_host: '10.0.0.9',
      ansible_user: 'deploy',
      ansible_port: 2222,
    })
    // The comments of the file are still there.
    expect(await readFile(join(root, source), 'utf8')).toContain('# Test inventory')
  })

  it('writes variables to host_vars when asked', async () => {
    await apply({
      type: 'saveHost',
      name: 'stage-app-01',
      groups: ['staging'],
      vars: { app_role: 'worker' },
      varsIn: 'host_vars',
    })
    expect(await readFile(join(root, 'inventory/host_vars/stage-app-01.yml'), 'utf8')).toContain(
      'app_role: worker',
    )
    expect((await model()).hosts['stage-app-01']!.vars).toMatchObject({ app_role: 'worker' })
  })

  it('changes a host: moves it to another group and changes its variables', async () => {
    await apply({
      type: 'saveHost',
      name: 'dev-db-01',
      groups: ['staging'],
      vars: { http_port: '9000' },
      varsIn: 'inventory',
    })
    const { groups, hosts } = await model()
    expect(groups['dev']!.hosts).not.toContain('dev-db-01')
    expect(groups['staging']!.hosts).toContain('dev-db-01')
    expect(hosts['dev-db-01']!.vars).toMatchObject({ http_port: 9000 })
  })

  it('removes a host and a group, and renames and moves groups', async () => {
    await apply({ type: 'removeHost', name: 'stage-web-01' })
    await apply({ type: 'addGroup', name: 'canary', parent: 'prod' })
    await apply({ type: 'renameGroup', from: 'canary', to: 'canaries' })
    await apply({ type: 'moveGroup', name: 'canaries', parent: 'staging' })
    let current = await model()
    expect(current.hosts['stage-web-01']).toBeUndefined()
    expect(current.groups['staging']!.children).toContain('canaries')
    expect(current.groups['prod']!.children).not.toContain('canaries')

    await apply({ type: 'removeGroup', name: 'dev' })
    current = await model()
    expect(current.groups['dev']).toBeUndefined()
    expect(Object.keys(current.hosts)).toContain('dev-web-01') // its hosts are not lost
  })

  it('puts the files back when Ansible no longer accepts the inventory', async () => {
    const before = await readFile(join(root, source), 'utf8')
    const failing = new InventoryEditor({
      getRoot: () => Promise.resolve(root),
      inventory: {
        load: () => Promise.resolve({ status: 'error', source, message: 'broken' }),
        exportYaml: () => Promise.resolve(undefined),
      },
    })
    const applied = await failing.apply(source, {
      type: 'saveHost',
      name: 'x-1',
      groups: ['dev'],
      vars: { a: '1' },
      varsIn: 'host_vars',
    })
    expect(applied).toEqual({ status: 'invalid', message: 'broken' })
    expect(await readFile(join(root, source), 'utf8')).toBe(before)
    await expect(readFile(join(root, 'inventory/host_vars/x-1.yml'), 'utf8')).rejects.toThrow()
  })

  it('refuses what cannot be done, without touching files', async () => {
    const reject = async (change: InventoryChange, reason: string) =>
      expect(await editor.apply(source, change)).toMatchObject({ status: 'rejected', reason })
    await reject(
      { type: 'saveHost', name: 'bad name', groups: [], vars: {}, varsIn: 'inventory' },
      'invalid-name',
    )
    await reject({ type: 'addGroup', name: 'dev' }, 'exists')
    await reject({ type: 'removeHost', name: 'ghost' }, 'not-found')
    await reject({ type: 'moveGroup', name: 'dev', parent: 'dev' }, 'cycle')
    expect(
      await editor.apply('inventory/hosts.ini', { type: 'addGroup', name: 'x' }),
    ).toMatchObject({
      status: 'rejected',
      reason: 'unsupported-source',
    })
    expect(await editor.apply('../out', { type: 'addGroup', name: 'x' })).toMatchObject({
      status: 'rejected',
    })
  })

  it('converts an INI inventory into a new YAML file with the same hosts, and keeps the original', async () => {
    const converted = await editor.convert('inventory/hosts.ini')
    if (converted.status !== 'ok') throw new Error(JSON.stringify(converted))
    expect(converted.path).toBe('inventory/hosts-2.yml')
    const result = await inventory.load(converted.path)
    if (result.status !== 'ok') throw new Error(JSON.stringify(result))
    expect(result.model.groups['prod']!.hosts.sort()).toEqual(['prod-db-01', 'prod-web-01'])
    expect(await readFile(join(root, 'inventory/hosts.ini'), 'utf8')).toContain('[dev]')
    expect(await editor.convert(source)).toMatchObject({ status: 'rejected' })
  })
})
