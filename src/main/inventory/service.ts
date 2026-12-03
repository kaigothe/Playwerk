import { realpath } from 'node:fs/promises'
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
