import { cp, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'
import { beforeAll, describe, expect, it } from 'vitest'
import { resolveHost, type ResolvedVariable } from '../../src/shared/project-model/precedence'
import { LocalController } from '../../src/main/bridge/local-controller'
import { InventoryService } from '../../src/main/inventory/service'
import { ModelService } from '../../src/main/model/service'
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

interface Case {
  name: string
  fixture: string
  /** Hosts expected in the project, to be sure the test looks at something. */
  hosts: string[]
}

const cases: Case[] = [
  {
    name: 'the test project',
    fixture: fixtureProject,
    hosts: ['dev-web-01', 'prod-web-01', 'prod-db-01'],
  },
  {
    name: 'the project of edge cases',
    fixture: resolve(repoRoot, 'test/fixtures/projekt-praezedenz'),
    hosts: ['web-1', 'web-2', 'app-1', 'prio-1', 'deep-1'],
  },
]

/** The value a YAML text stands for, when it is a plain value; `undefined` for an expression. */
function plainValue(text: string): unknown {
  if (/\{\{|\{%/.test(text)) return undefined
  try {
    return parse(text)
  } catch {
    return undefined
  }
}

/**
 * Ansible is the reference. For every host of two projects, what the static analysis says wins
 * for each variable is compared with what `ansible-inventory --host` reports. A difference is
 * allowed only for a variable the analysis marks as uncertain.
 */
describe.skipIf(!available && !isCI)('the static analysis against Ansible', () => {
  for (const testCase of cases) {
    describe(testCase.name, () => {
      let root: string
      let inventorySource: string
      let hosts: string[]
      let inventory: Awaited<ReturnType<InventoryService['load']>> & { status: 'ok' }
      let oracle: (host: string) => Promise<Record<string, unknown>>
      let resolveFor: (host: string) => Promise<ReturnType<typeof resolveHost>>

      beforeAll(async () => {
        root = join(await mkdtemp(join(tmpdir(), 'playwerk-oracle-')), 'project')
        await cp(testCase.fixture, root, { recursive: true })

        // The vault password of the test project, when it has one.
        const store = new SecretStore(join(root, '..', 'secrets.json'), noKeychain)
        const passFile = join(root, '.vault-pass-test')
        const password = await readFile(passFile, 'utf8').then(
          (text) => text.trim(),
          () => undefined,
        )
        if (password) await store.set(root, 'default', password, false)
        const vault = new VaultService({
          getRoot: () => Promise.resolve(root),
          projectVaultIds: () => Promise.resolve([]),
          store,
          controller: () => Promise.resolve(controller),
          locateTool: (tool) => controller.which(tool),
          toolEnv: () => Promise.resolve(env),
          clientProgram: join(repoRoot, 'resources/ansible/vault-client.py'),
        })
        const inventoryService = new InventoryService({
          getRoot: () => Promise.resolve(root),
          configuredInventory: () => Promise.resolve(undefined),
          usualInventories: () => Promise.resolve([]),
          controller: () => Promise.resolve(controller),
          locateTool: (tool) => controller.which(tool),
          toolEnv: () => Promise.resolve(env),
          vaultSession: () => vault.session(),
        })
        inventorySource = (await inventoryService.sources()).sources[0]!
        const loaded = await inventoryService.load(inventorySource)
        if (loaded.status !== 'ok') throw new Error(JSON.stringify(loaded))
        inventory = loaded
        hosts = Object.keys(loaded.model.hosts)

        oracle = async (host) => {
          const session = await vault.session()
          try {
            const result = await controller.run(
              (await controller.which('ansible-inventory'))!,
              ['-i', inventorySource, '--host', host, ...(session?.args ?? [])],
              { cwd: root, env: { ...env, ...session?.env }, timeoutMs: 60_000 },
            )
            if (result.exitCode !== 0) throw new Error(result.stderr)
            return JSON.parse(result.stdout.slice(result.stdout.indexOf('{'))) as Record<
              string,
              unknown
            >
          } finally {
            await session?.close()
          }
        }

        const modelService = new ModelService({
          getRoot: () => Promise.resolve(root),
          inventorySources: () => Promise.resolve([inventorySource]),
        })
        resolveFor = async (host) =>
          // With the project folder as working folder, `ansible-inventory` reads the playbook levels too.
          resolveHost(await modelService.model(), inventory.model, host)
      }, 180_000)

      it('has the hosts the test expects', () => {
        for (const host of testCase.hosts) expect(hosts).toContain(host)
      })

      it('gives, for every host and variable, the same winner as Ansible (uncertain variables excepted)', async () => {
        const differences: string[] = []
        let compared = 0
        for (const host of hosts) {
          const [expected, resolution] = [await oracle(host), await resolveFor(host)]
          const byName = new Map<string, ResolvedVariable>(
            resolution.variables.map((v) => [v.name, v]),
          )

          for (const [name, value] of Object.entries(expected)) {
            // Ansible's own variables in the inventory output.
            if (
              name.startsWith('inventory_') ||
              name === 'group_names' ||
              name === 'groups' ||
              name === 'omit'
            )
              continue
            const ours = byName.get(name)
            if (!ours) {
              // The analysis cannot see into a file that is encrypted as a whole.
              if (resolution.encryptedFiles.length === 0)
                differences.push(`${host}: ${name} is not found by the analysis`)
              continue
            }
            if (ours.uncertain || ours.winner.certainty !== 'static') continue
            const mine = plainValue(ours.winner.value)
            if (mine === undefined) continue // an expression: shown as it stands, not compared
            compared++
            if (JSON.stringify(mine) !== JSON.stringify(value)) {
              differences.push(
                `${host}: ${name}: analysis says ${JSON.stringify(mine)} (${ours.winner.path}:${ours.winner.line}), Ansible says ${JSON.stringify(value)}`,
              )
            }
          }
          for (const name of byName.keys()) {
            // Consumed by Ansible itself, not reported as a variable of the host.
            if (name === 'ansible_group_priority') continue
            if (
              !(name in expected) &&
              byName.get(name)!.winner.certainty === 'static' &&
              !byName.get(name)!.uncertain
            ) {
              differences.push(
                `${host}: ${name} is found by the analysis but not reported by Ansible`,
              )
            }
          }
        }
        expect(differences).toEqual([])
        expect(compared).toBeGreaterThanOrEqual(10)
      }, 180_000)
    })
  }

  it('gets the edge cases right, by name (so that a failure above says which rule)', async () => {
    const root = resolve(repoRoot, 'test/fixtures/projekt-praezedenz')
    const modelService = new ModelService({
      getRoot: () => Promise.resolve(root),
      inventorySources: () => Promise.resolve(['inventory/hosts.yml']),
    })
    const model = await modelService.model()
    const inventoryJson = JSON.parse(
      (
        await controller.run(
          (await controller.which('ansible-inventory'))!,
          ['-i', 'inventory/hosts.yml', '--list'],
          { cwd: root, env },
        )
      ).stdout,
    ) as Record<string, { hosts?: string[]; children?: string[] }>
    const inventory = {
      groups: Object.fromEntries(
        Object.entries(inventoryJson)
          .filter(([name]) => name !== '_meta')
          .map(([name, group]) => [
            name,
            { name, children: group.children ?? [], hosts: group.hosts ?? [], vars: {} },
          ]),
      ),
      hosts: {} as Record<
        string,
        { name: string; groups: string[]; vars: Record<string, unknown> }
      >,
      roots: [],
    }
    for (const group of Object.values(inventory.groups)) {
      for (const host of group.hosts) {
        inventory.hosts[host] ??= { name: host, groups: [], vars: {} }
        if (group.name !== 'all') inventory.hosts[host]!.groups.push(group.name)
      }
    }
    const win = (host: string, name: string) =>
      resolveHost(model, inventory, host).variables.find((v) => v.name === name)!.winner.value
    expect(win('web-1', 'winner_check')).toBe('web') // web comes after app
    expect(win('web-2', 'winner_check')).toBe('zeta') // zeta comes after web
    expect(win('prio-1', 'prio_check')).toBe('high') // ansible_group_priority 20 beats 5
    expect(win('deep-1', 'depth_check')).toBe('child') // the deeper group beats its parent
    expect(win('web-1', 'shared')).toBe('playbook host_vars/web-1') // level 10 beats 9 and below
    expect(win('app-1', 'shared')).toBe('playbook group_vars/all') // level 5 beats the inventory's group_vars/all (4)
    expect(win('web-2', 'shared')).toBe('inventory group_vars/web') // level 6 beats the playbook's group_vars/all (5)
  }, 120_000)
})
