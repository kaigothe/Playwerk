import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { LocalController } from '../../src/main/bridge/local-controller'
import { SecretStore, type SafeStorage } from '../../src/main/vault/secret-store'
import { VaultService } from '../../src/main/vault/service'
import { InventoryInputError, InventoryService } from '../../src/main/inventory/service'
import { fixtureProject, hasCommand, isCI, repoRoot } from './helpers'

const available = await hasCommand('ansible-inventory')
const env = process.env as Record<string, string>
const controller = new LocalController(env)
/** Nothing is kept in a keychain here: the password lives in memory only. */
const noKeychain: SafeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: () => Buffer.alloc(0),
  decryptString: () => '',
}

describe.skipIf(!available && !isCI)('inventory with ansible-inventory', () => {
  let root: string
  const service = (overrides: Partial<ConstructorParameters<typeof InventoryService>[0]> = {}) =>
    new InventoryService({
      getRoot: () => Promise.resolve(root),
      configuredInventory: () => Promise.resolve(undefined),
      usualInventories: () => Promise.resolve(['inventory']),
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vaultSession: () => Promise.resolve(undefined),
      ...overrides,
    })

  /** The same, with the vault of the test project unlocked. */
  let unlocked: InventoryService

  beforeAll(async () => {
    root = join(await mkdtemp(join(tmpdir(), 'playwerk-inv-')), 'project')
    await cp(fixtureProject, root, { recursive: true })

    const password = (await readFile(join(fixtureProject, '.vault-pass-test'), 'utf8')).trim()
    const store = new SecretStore(
      join(await mkdtemp(join(tmpdir(), 'playwerk-inv-secrets-')), 'secrets.json'),
      noKeychain,
    )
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
    unlocked = service({ vaultSession: () => vault.session() })
  })

  it('needs the vault when something in the inventory is encrypted', async () => {
    expect(await service().load('inventory/hosts.yml')).toEqual({
      status: 'vault-locked',
      source: 'inventory/hosts.yml',
    })
  })

  it('finds the inventory of the test project, the one ansible.cfg names first', async () => {
    expect(await service().sources()).toEqual({
      sources: ['inventory/hosts.yml', 'inventory'],
      preferred: 'inventory/hosts.yml',
    })
  })

  it.each(['inventory/hosts.yml', 'inventory/hosts.ini'])(
    'lists environments and roles with the right hosts (%s)',
    async (source) => {
      const result = await unlocked.load(source)
      if (result.status !== 'ok') throw new Error(JSON.stringify(result))
      const { groups, hosts } = result.model
      expect(groups['dev']!.hosts).toEqual(['dev-web-01', 'dev-db-01'])
      expect(groups['staging']!.hosts).toEqual(['stage-web-01'])
      expect(groups['prod']!.hosts).toEqual(['prod-web-01', 'prod-db-01'])
      expect(groups['webservers']!.hosts).toEqual(['dev-web-01', 'stage-web-01', 'prod-web-01'])
      expect(hosts['prod-web-01']!.groups).toEqual(['prod', 'webservers'])
      expect(Object.keys(hosts)).toHaveLength(5)
      expect(result.model.roots).toEqual(
        expect.arrayContaining(['dev', 'staging', 'prod', 'webservers', 'dbservers']),
      )
    },
  )

  it('reports what Ansible reports for a host: host vars beat group vars', async () => {
    const result = await unlocked.load('inventory/hosts.yml')
    if (result.status !== 'ok') throw new Error(JSON.stringify(result))
    expect(result.model.hosts['prod-web-01']!.vars).toMatchObject({
      http_port: 443,
      app_env: 'prod',
      ansible_connection: 'local',
    })
    expect(result.model.hosts['dev-web-01']!.vars).toMatchObject({ app_env: 'dev' })
  })

  it('does not hand out encrypted values', async () => {
    const result = await unlocked.load('inventory/hosts.yml')
    if (result.status !== 'ok') throw new Error(JSON.stringify(result))
    const vars = result.model.hosts['prod-db-01']!.vars
    expect(vars['db_password']).toEqual({ __playwerk: 'vault' })
    expect(JSON.stringify(result.model)).not.toContain('ANSIBLE_VAULT')
  })

  it('reports a broken inventory with its file and line', async () => {
    await writeFile(join(root, 'inventory/broken.yml'), 'all:\n  hosts:\n    a: [\n')
    const result = await unlocked.load('inventory/broken.yml')
    expect(result.status).toBe('error')
    if (result.status === 'error') {
      expect(result.message).not.toBe('')
      expect(result.file).toBe('inventory/broken.yml')
      expect(result.line).toBeGreaterThan(0)
    }
  })

  it('says when Ansible is not installed, and refuses paths outside the project', async () => {
    expect(
      await service({ locateTool: () => Promise.resolve(undefined) }).load('inventory'),
    ).toEqual({
      status: 'no-ansible',
    })
    await expect(service().load('../elsewhere')).rejects.toBeInstanceOf(InventoryInputError)
    await expect(service().load('/etc/hosts')).rejects.toBeInstanceOf(InventoryInputError)
  })
})
