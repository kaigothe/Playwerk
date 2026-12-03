import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { InventoryResult, InventorySources } from '@shared/inventory'
import type { Controller } from '../bridge/controller'
import { runAnsibleWithVaultArgs } from './run'
import { describeInventoryError } from './error'
import { parseInventoryList } from './model'
import { discoverInventorySources, insideProject } from './sources'

const NEEDS_VAULT = /no vault secrets found|Decryption failed|vault password/i
const PARSE_FAILED = /Failed to parse inventory|Unable to parse/i

export class InventoryInputError extends Error {}

export interface InventoryDeps {
  getRoot: () => Promise<string | undefined>
  /** `inventory` from `.playwerk/project.json`. */
  configuredInventory: () => Promise<string | undefined>
  /** Inventories at the usual places, from the project scan. */
  usualInventories: () => Promise<string[]>
  controller: () => Promise<Controller>
  locateTool: (tool: string) => Promise<string | undefined>
  toolEnv: () => Promise<Record<string, string>>
  /** Arguments and environment that let Ansible use the unlocked vaults. */
  vaultSession: () => Promise<
    { args: string[]; env: Record<string, string>; close: () => Promise<void> } | undefined
  >
}

export class InventoryService {
  constructor(private readonly deps: InventoryDeps) {}

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new InventoryInputError('No project is open.')
    return root
  }

  async sources(): Promise<InventorySources> {
    const root = await this.root()
    return discoverInventorySources(
      root,
      await this.deps.configuredInventory(),
      await this.deps.usualInventories(),
    )
  }

  /**
   * The inventory file as YAML, as `ansible-inventory --list --yaml --export` writes it; undefined
   * if Ansible fails. The file is listed alone, in a folder of its own: what `group_vars/` and
   * `host_vars/` next to it set stays where it is, and is not copied into the new file.
   */
  async exportYaml(source: string): Promise<string | undefined> {
    const root = await this.root()
    const rel = insideProject(root, source)
    if (rel === undefined)
      throw new InventoryInputError('The inventory must be inside the project.')
    const tool = await this.deps.locateTool('ansible-inventory')
    if (!tool) return undefined

    const folder = await mkdtemp(join(tmpdir(), 'playwerk-export-'))
    try {
      const name = basename(rel)
      await writeFile(join(folder, name), await readFile(join(root, rel)), { mode: 0o600 })
      const result = await (
        await this.deps.controller()
      ).run(tool, ['-i', name, '--list', '--yaml', '--export'], {
        cwd: folder,
        env: await this.deps.toolEnv(),
        timeoutMs: 60_000,
        maxCapturedBytes: 20 * 1024 * 1024,
      })
      if (result.exitCode !== 0) return undefined
      const start = result.stdout.indexOf('all:')
      return start < 0 ? undefined : result.stdout.slice(start)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }

  /** Lists the hosts and groups of one inventory with `ansible-inventory --list`. */
  async load(source: string): Promise<InventoryResult> {
    const root = await this.root()
    const rel = insideProject(root, source)
    if (rel === undefined)
      throw new InventoryInputError('The inventory must be inside the project.')

    const tool = await this.deps.locateTool('ansible-inventory')
    if (!tool) return { status: 'no-ansible' }

    const result = await runAnsibleWithVaultArgs(this.deps.vaultSession, async (extra) =>
      (await this.deps.controller()).run(tool, ['-i', rel, '--list', ...extra.args], {
        cwd: root,
        env: { ...(await this.deps.toolEnv()), ...extra.env },
        timeoutMs: 60_000,
        maxCapturedBytes: 20 * 1024 * 1024,
      }),
    )
    const output = `${result.stderr}\n${result.stdout}`
    if (NEEDS_VAULT.test(output)) return { status: 'vault-locked', source: rel }
    const model = result.exitCode === 0 ? parseInventoryList(result.stdout) : undefined
    // A file Ansible cannot parse is a warning, and the list is then empty: that is no inventory.
    const unparsed =
      result.stderr.match(PARSE_FAILED) !== null && Object.keys(model?.hosts ?? {}).length === 0
    if (model && !unparsed) return { status: 'ok', source: rel, model }
    return {
      status: 'error',
      source: rel,
      ...describeInventoryError(
        result.stderr || result.stdout,
        root,
        await realpath(root).catch(() => root),
      ),
    }
  }
}
