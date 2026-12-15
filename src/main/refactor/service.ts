import { randomUUID } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { applyHits, planRename } from '@shared/refactor/rename'
import type { RenameDone, RenameKind, RenameReply, SourceFile } from '@shared/refactor/types'
import { normaliseRelative, resolveInside } from '../workspace/safe-path'
import { writeTextFile } from '../workspace/files'

const SKIPPED = new Set([
  '.git',
  'node_modules',
  '.venv',
  '__pycache__',
  '.idea',
  '.vscode',
  '.ansible',
  '.playwerk',
])
const MAX_FILES = 5000
const MAX_TEXT_BYTES = 1024 * 1024
const TEXT = /\.(ya?ml|j2|jinja2?|tpl|ini)$/i
/** How many renamings can be taken back. */
const UNDO_DEPTH = 5

export class RefactorError extends Error {
  constructor(
    readonly reason: 'no-project' | 'unknown-plan' | 'stale' | 'changed' | 'unknown-undo',
    message: string,
  ) {
    super(message)
    this.name = 'RefactorError'
  }
}

export interface RefactorDeps {
  getRoot: () => Promise<string | undefined>
  /** The inventories of the project (relative paths). */
  inventorySources: () => Promise<string[]>
}

interface Stored {
  plan: RenameReply
  texts: Map<string, string>
}

interface Done {
  id: string
  files: Array<{ path: string; before: string; after: string }>
}

/**
 * Renaming across the project (M9): `plan` reads the files and says what would change, `apply`
 * changes the places the user kept, `undo` puts the files back as they were (when nobody has
 * touched them since).
 */
export class RefactorService {
  private readonly plans = new Map<string, Stored>()
  private readonly done: Done[] = []

  constructor(private readonly deps: RefactorDeps) {}

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new RefactorError('no-project', 'No project is open.')
    return root
  }

  private async read(
    root: string,
    inventories: string[],
  ): Promise<{ files: SourceFile[]; incomplete: boolean }> {
    const files: SourceFile[] = []
    let incomplete = false
    const inventoryDirs = inventories.map((source) =>
      /\.[a-z0-9]+$/i.test(source) ? source.slice(0, Math.max(source.lastIndexOf('/'), 0)) : source,
    )
    const wanted = (path: string, name: string): boolean =>
      TEXT.test(name) ||
      inventories.includes(path) ||
      (!/\.[a-z0-9]+$/i.test(name) &&
        inventoryDirs.some((dir) => dir !== '' && path.startsWith(`${dir}/`)))

    const visit = async (dir: string, depth: number): Promise<void> => {
      if (incomplete) return
      if (depth > 12) {
        incomplete = true
        return
      }
      const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (incomplete) return
        if (SKIPPED.has(entry.name)) continue
        const path = dir === '' ? entry.name : `${dir}/${entry.name}`
        if (entry.isDirectory()) await visit(path, depth + 1)
        else if (entry.isFile() && wanted(path, entry.name)) {
          if (files.length >= MAX_FILES) {
            incomplete = true
            return
          }
          const info = await stat(join(root, path)).catch(() => undefined)
          if (!info || info.size > MAX_TEXT_BYTES) continue
          const text = await readFile(join(root, path), 'utf8').catch(() => undefined)
          if (text !== undefined) files.push({ path, text })
        }
      }
    }
    await visit('', 0)
    return { files, incomplete }
  }

  /** What renaming would change. Nothing is written. */
  async plan(kind: RenameKind, from: string, to: string): Promise<RenameReply> {
    const root = await this.root()
    const inventories = await this.deps.inventorySources()
    const { files, incomplete } = await this.read(root, inventories)
    const plan = planRename(kind, from, to, files, { inventorySources: inventories })
    const reply: RenameReply = { ...plan, id: randomUUID(), incomplete }
    // Only the files with places are kept, to check that they are as they were when it is applied.
    const wanted = new Set(plan.hits.map((hit) => hit.path))
    this.plans.set(reply.id, {
      plan: reply,
      texts: new Map(
        files.filter((file) => wanted.has(file.path)).map((file) => [file.path, file.text]),
      ),
    })
    // Old plans are of no use once there are many.
    for (const id of [...this.plans.keys()].slice(0, -10)) this.plans.delete(id)
    return reply
  }

  /** Renames at the places of the plan, except those in `exclude` (hit ids). */
  async apply(id: string, exclude: readonly string[]): Promise<RenameDone> {
    const root = await this.root()
    const stored = this.plans.get(id)
    if (!stored) throw new RefactorError('unknown-plan', 'This plan is not known any more.')
    const skip = new Set(exclude)
    const hits = stored.plan.hits.filter((hit) => !skip.has(hit.id))
    const byFile = new Map<string, typeof hits>()
    for (const hit of hits) byFile.set(hit.path, [...(byFile.get(hit.path) ?? []), hit])

    // Every file must be as it was when the plan was made, before any is written.
    const changes: Done['files'] = []
    for (const [path, list] of byFile) {
      const before = stored.texts.get(path)
      const rel = normaliseRelative(path)
      const current = await readFile(await resolveInside(root, rel), 'utf8').catch(() => undefined)
      if (before === undefined || current !== before)
        throw new RefactorError('stale', `${path} was changed since the preview.`)
      changes.push({ path: rel, before, after: applyHits(before, list, stored.plan.to) })
    }
    await this.write(root, changes, 'after')
    this.plans.delete(id)
    const done: Done = { id: randomUUID(), files: changes }
    this.done.push(done)
    while (this.done.length > UNDO_DEPTH) this.done.shift()
    return { id: done.id, files: changes.length, places: hits.length }
  }

  /** Writes all files; when one fails, the ones already written are put back. */
  private async write(
    root: string,
    files: Done['files'],
    which: 'before' | 'after',
  ): Promise<void> {
    const other = which === 'after' ? 'before' : 'after'
    const written: Done['files'] = []
    try {
      for (const file of files) {
        await writeTextFile(root, file.path, file[which])
        written.push(file)
      }
    } catch (error) {
      for (const file of written)
        await writeTextFile(root, file.path, file[other]).catch(() => undefined)
      throw error
    }
  }

  /** Puts the files of a renaming back, when none of them was changed since. */
  async undo(id: string): Promise<{ files: number }> {
    const root = await this.root()
    const index = this.done.findIndex((done) => done.id === id)
    const done = this.done[index]
    if (!done)
      throw new RefactorError('unknown-undo', 'This renaming cannot be taken back any more.')
    for (const file of done.files) {
      const current = await readFile(await resolveInside(root, file.path), 'utf8').catch(
        () => undefined,
      )
      if (current !== file.after)
        throw new RefactorError('changed', `${file.path} was changed since the renaming.`)
    }
    await this.write(root, done.files, 'before')
    this.done.splice(index, 1)
    return { files: done.files.length }
  }
}
