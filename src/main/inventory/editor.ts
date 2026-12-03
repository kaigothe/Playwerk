import { readFile, stat, unlink } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { parseDocument } from 'yaml'
import type {
  EditRejection,
  InventoryApplied,
  InventoryChange,
  InventoryConverted,
  InventoryPreview,
} from '@shared/inventory'
import { writeTextFile } from '../workspace/files'
import { resolveInside } from '../workspace/safe-path'
import { fileDiff } from './diff'
import {
  addGroup,
  addHost,
  addHostToGroup,
  coerceValue,
  groupsOfHost,
  hostExists,
  InventoryEditError,
  loadInventory,
  moveGroup,
  removeGroup,
  removeHost,
  renameGroup,
  serialize,
  setHostVars,
  HOST_NAME,
  VAR_NAME,
  type VarValue,
} from './edit'
import type { InventoryService } from './service'
import { insideProject } from './sources'

/** One file of a change: what is on disk (undefined: not there yet) and what it becomes. */
interface FilePlan {
  path: string
  before: string | undefined
  after: string
}

class Unsupported extends Error {}

const INVENTORY_FILE_NAMES = ['hosts.yml', 'hosts.yaml', 'inventory.yml', 'inventory.yaml']
const YAML_FILE = /\.ya?ml$/i

export interface EditorDeps {
  getRoot: () => Promise<string | undefined>
  inventory: Pick<InventoryService, 'load' | 'exportYaml'>
}

export class InventoryEditor {
  constructor(private readonly deps: EditorDeps) {}

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new Unsupported('No project is open.')
    return root
  }

  private async read(root: string, path: string): Promise<string | undefined> {
    const absolute = await resolveInside(root, path)
    try {
      return await readFile(absolute, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }

  /** The YAML file the forms write to: the source itself, or the usual file in an inventory folder. */
  private async inventoryFile(root: string, source: string): Promise<string> {
    const rel = insideProject(root, source)
    if (rel === undefined) throw new Unsupported('The inventory must be inside the project.')
    const info = await stat(join(root, rel)).catch(() => undefined)
    if (info?.isDirectory()) {
      for (const name of INVENTORY_FILE_NAMES) {
        if ((await stat(join(root, rel, name)).catch(() => undefined))?.isFile())
          return `${rel}/${name}`
      }
      throw new Unsupported('This inventory folder has no hosts.yml; it can only be read.')
    }
    if (!info || !YAML_FILE.test(rel)) {
      throw new Unsupported(
        'Only YAML inventories can be changed. An INI inventory can be converted.',
      )
    }
    return rel
  }

  private async plan(root: string, source: string, change: InventoryChange): Promise<FilePlan[]> {
    const file = await this.inventoryFile(root, source)
    const before = await this.read(root, file)
    if (before === undefined) throw new Unsupported('The inventory file is gone.')
    if (before.startsWith('$ANSIBLE_VAULT;'))
      throw new Unsupported('This inventory file is encrypted.')
    const doc = loadInventory(before)
    const plans: FilePlan[] = []

    switch (change.type) {
      case 'saveHost': {
        const vars = cleanVars(change.vars)
        const exists = hostExists(doc, change.name)
        const wanted = change.groups.length > 0 ? change.groups : ['all']
        const inFile = change.varsIn === 'inventory'
        if (!exists) {
          addHost(doc, change.name, wanted[0] === 'all' ? undefined : wanted[0], inFile ? vars : {})
          for (const group of wanted.slice(1)) addHostToGroup(doc, change.name, group)
        } else {
          const current = groupsOfHost(doc, change.name)
          for (const group of wanted)
            if (!current.includes(group)) addHostToGroup(doc, change.name, group)
          for (const group of current)
            if (!wanted.includes(group)) removeHost(doc, change.name, group)
          if (inFile && Object.keys(vars).length > 0) setHostVars(doc, change.name, vars)
        }
        if (!inFile) {
          const path = posix.join(posix.dirname(file), 'host_vars', `${change.name}.yml`)
          plans.push(await this.hostVarsPlan(root, path, vars))
        }
        break
      }
      case 'removeHost':
        removeHost(doc, change.name)
        break
      case 'addGroup':
        addGroup(doc, change.name, change.parent)
        break
      case 'renameGroup':
        renameGroup(doc, change.from, change.to)
        break
      case 'removeGroup':
        removeGroup(doc, change.name)
        break
      case 'moveGroup':
        moveGroup(doc, change.name, change.parent)
        break
    }
    const after = serialize(doc)
    return [{ path: file, before, after }, ...plans].filter((plan) => plan.after !== plan.before)
  }

  private async hostVarsPlan(
    root: string,
    path: string,
    vars: Record<string, VarValue | null>,
  ): Promise<FilePlan> {
    const before = await this.read(root, path)
    const doc = parseDocument(before ?? '')
    if (doc.errors.length > 0)
      throw new InventoryEditError(
        'invalid-yaml',
        `${path}: ${doc.errors[0]!.message.split('\n')[0]}`,
      )
    if (doc.contents === null) doc.contents = doc.createNode({}) as never
    for (const [key, value] of Object.entries(vars)) {
      if (value === null) doc.delete(key)
      else doc.set(key, value)
    }
    return { path, before, after: doc.toString({ lineWidth: 0 }) }
  }

  private rejected(error: unknown): EditRejection | undefined {
    if (error instanceof InventoryEditError) {
      return { status: 'rejected', reason: error.reason, message: error.message }
    }
    if (error instanceof Unsupported) {
      return { status: 'rejected', reason: 'unsupported-source', message: error.message }
    }
    return undefined
  }

  /** What a change would do to the files, without writing anything. */
  async preview(source: string, change: InventoryChange): Promise<InventoryPreview> {
    try {
      const root = await this.root()
      const plans = await this.plan(root, source, change)
      return {
        status: 'ok',
        files: plans.map((plan) => fileDiff(plan.path, plan.before, plan.after)),
      }
    } catch (error) {
      const rejection = this.rejected(error)
      if (rejection) return rejection
      throw error
    }
  }

  /**
   * Writes a change and asks Ansible whether the inventory is still good. If it is not, the files
   * are put back as they were.
   */
  async apply(source: string, change: InventoryChange): Promise<InventoryApplied> {
    let root: string
    let plans: FilePlan[]
    try {
      root = await this.root()
      plans = await this.plan(root, source, change)
    } catch (error) {
      const rejection = this.rejected(error)
      if (rejection) return rejection
      throw error
    }

    const written: FilePlan[] = []
    const rollback = async () => {
      for (const plan of written.reverse()) {
        if (plan.before === undefined)
          await unlink(await resolveInside(root, plan.path)).catch(() => undefined)
        else await writeTextFile(root, plan.path, plan.before)
      }
    }
    try {
      for (const plan of plans) {
        await writeTextFile(root, plan.path, plan.after)
        written.push(plan)
      }
      const result = await this.deps.inventory.load(source)
      if (result.status === 'error') {
        await rollback()
        return { status: 'invalid', message: result.message }
      }
      return { status: 'ok', result }
    } catch (error) {
      await rollback()
      throw error
    }
  }

  /** Writes an INI (or other) inventory as a new YAML file next to it. Never overwrites a file. */
  async convert(source: string): Promise<InventoryConverted> {
    try {
      const root = await this.root()
      const rel = insideProject(root, source)
      if (rel === undefined) throw new Unsupported('The inventory must be inside the project.')
      const info = await stat(join(root, rel)).catch(() => undefined)
      if (!info?.isFile() || YAML_FILE.test(rel)) {
        throw new Unsupported('Only an inventory file that is not YAML can be converted.')
      }
      const yaml = await this.deps.inventory.exportYaml(rel)
      if (yaml === undefined)
        return { status: 'failed', message: 'Ansible could not export the inventory.' }

      const base = posix.basename(rel).replace(/\.[^.]*$/, '')
      let target = posix.join(posix.dirname(rel), `${base}.yml`)
      for (let n = 2; (await this.read(root, target)) !== undefined; n++) {
        target = posix.join(posix.dirname(rel), `${base}-${n}.yml`)
      }
      await writeTextFile(root, target, yaml)
      return { status: 'ok', path: target }
    } catch (error) {
      const rejection = this.rejected(error)
      if (rejection) return rejection
      throw error
    }
  }
}

/** The values of the form: names checked, numbers and booleans recognised, empty values mean "remove". */
function cleanVars(vars: Record<string, string>): Record<string, VarValue | null> {
  const out: Record<string, VarValue | null> = {}
  for (const [key, raw] of Object.entries(vars)) {
    if (!VAR_NAME.test(key))
      throw new InventoryEditError('invalid-name', `Variable name "${key}" cannot be used.`)
    out[key] = raw.trim() === '' ? null : coerceValue(raw)
  }
  return out
}

export { HOST_NAME, dirname }
