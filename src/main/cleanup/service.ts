import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { analyse, type CleanupFile, type CleanupReport } from '@shared/cleanup'
import type { ProjectModel } from '@shared/project-model/types'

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
const MAX_TEXT_BYTES = 1024 * 1024
const TEXT = /\.(ya?ml|j2|jinja2?|tpl|json)$/i

export interface CleanupDeps {
  getRoot: () => Promise<string | undefined>
  model: () => Promise<ProjectModel>
}

/** The clean-up report of the open project (M5-01): reads the files, asks the model, finds what is left over. */
export class CleanupService {
  constructor(private readonly deps: CleanupDeps) {}

  async report(): Promise<CleanupReport> {
    const root = await this.deps.getRoot()
    if (!root) throw new Error('No project is open.')
    const files: CleanupFile[] = []
    let incomplete = false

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
        const rel = dir === '' ? entry.name : `${dir}/${entry.name}`
        if (entry.isDirectory()) await visit(rel, depth + 1)
        else if (entry.isFile()) {
          if (files.length >= MAX_FILES) {
            incomplete = true
            return
          }
          if (!TEXT.test(entry.name)) {
            files.push({ path: rel })
            continue
          }
          const info = await stat(join(root, rel)).catch(() => undefined)
          const text =
            info && info.size <= MAX_TEXT_BYTES
              ? await readFile(join(root, rel), 'utf8').catch(() => undefined)
              : undefined
          files.push(text === undefined ? { path: rel } : { path: rel, text })
        }
      }
    }
    await visit('', 0)

    return { findings: analyse({ model: await this.deps.model(), files }), incomplete }
  }
}
