import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { buildProjectModel, ProjectIndex, type ProjectModel } from '@shared/project-model'

// `.ansible` holds the collections Ansible installs into the project: not the user's own variables.
const SKIPPED = new Set([
  '.git',
  'node_modules',
  '.venv',
  '__pycache__',
  '.idea',
  '.vscode',
  '.ansible',
])
const MAX_FILES = 5000
const MAX_BYTES = 1024 * 1024
const READ = /\.(ya?ml|json|j2)$/i

export interface ModelDeps {
  getRoot: () => Promise<string | undefined>
  /** The inventories of the project (relative paths): where its `group_vars` and `host_vars` live. */
  inventorySources: () => Promise<string[]>
}

interface Seen {
  mtimeMs: number
  size: number
}

/**
 * The variable model of the open project. It is read when first asked for and kept up to date by
 * looking at the files before each answer: the folders are walked and only files whose time or
 * size changed are read again (the walk is a stat per file, the cheap part).
 */
export class ModelService {
  private root: string | undefined
  private index: ProjectIndex | undefined
  private seen = new Map<string, Seen>()
  private syncing: Promise<void> | undefined

  constructor(private readonly deps: ModelDeps) {}

  private async walk(root: string): Promise<Map<string, Seen>> {
    const found = new Map<string, Seen>()
    const visit = async (dir: string, depth: number): Promise<void> => {
      if (depth > 12 || found.size >= MAX_FILES) return
      const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (SKIPPED.has(entry.name)) continue
        const rel = dir === '' ? entry.name : `${dir}/${entry.name}`
        if (entry.isDirectory()) await visit(rel, depth + 1)
        else if (entry.isFile() && READ.test(entry.name)) {
          const info = await stat(join(root, rel)).catch(() => undefined)
          if (info && info.size <= MAX_BYTES && found.size < MAX_FILES) {
            found.set(rel, { mtimeMs: info.mtimeMs, size: info.size })
          }
        }
      }
    }
    await visit('', 0)
    return found
  }

  /** Brings the index in step with the files. */
  private async sync(): Promise<ProjectIndex> {
    // One sync at a time: a second question waits for the first one's work.
    while (this.syncing) await this.syncing
    let finish!: () => void
    this.syncing = new Promise<void>((resolve) => (finish = resolve))
    try {
      const root = await this.deps.getRoot()
      if (!root) throw new Error('No project is open.')
      const sources = await this.deps.inventorySources()
      if (root !== this.root || !this.index) {
        this.root = root
        this.index = new ProjectIndex({ inventorySources: sources })
        this.seen = new Map()
      } else {
        this.index.setOptions({ inventorySources: sources })
      }
      const now = await this.walk(root)
      for (const path of this.seen.keys()) {
        if (!now.has(path)) this.index.update(path, undefined)
      }
      for (const [path, info] of now) {
        const before = this.seen.get(path)
        if (before && before.mtimeMs === info.mtimeMs && before.size === info.size) continue
        this.index.update(path, await readFile(join(root, path), 'utf8').catch(() => undefined))
      }
      this.seen = now
      return this.index
    } finally {
      this.syncing = undefined
      finish()
    }
  }

  async model(): Promise<ProjectModel> {
    return (await this.sync()).model
  }

  /**
   * The model with the names from files that are encrypted as a whole, where `namesOf` can read them
   * (the vault is open). The names come as definitions with an encrypted value, placed by the same
   * rules as any file of that path; a file whose names are known is no longer "unknown content".
   * The values are never part of it.
   */
  async modelWithVaultNames(
    namesOf: (path: string) => Promise<string[] | undefined>,
  ): Promise<ProjectModel> {
    const base = await this.model()
    if (base.encryptedFiles.length === 0) return base
    const files: Array<{ path: string; text: string }> = []
    for (const path of base.encryptedFiles) {
      const names = await namesOf(path).catch(() => undefined)
      if (!names || names.length === 0) continue
      files.push({ path, text: names.map((n) => `${JSON.stringify(n)}: !vault x\n`).join('') })
    }
    if (files.length === 0) return base
    const named = buildProjectModel(files, { inventorySources: await this.deps.inventorySources() })
    const placed = new Set(named.definitions.map((definition) => definition.path))
    return {
      ...base,
      definitions: [...base.definitions, ...named.definitions],
      encryptedFiles: base.encryptedFiles.filter((path) => !placed.has(path)),
    }
  }
}
