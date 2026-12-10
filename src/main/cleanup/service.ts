import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  analyse,
  isIgnored,
  type CleanupFile,
  type CleanupIgnore,
  type CleanupReport,
} from '@shared/cleanup'
import { removeVariable, type PreviewLine } from '@shared/cleanup/remove'
import type { ProjectModel } from '@shared/project-model/types'
import { CONFIG_FILE, readProjectConfig, withCleanupIgnore } from '../project/config'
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

    const ignored = await this.exceptions(root)
    const findings = analyse({ model: await this.deps.model(), files }).filter(
      (finding) => !isIgnored(finding, ignored),
    )
    return { findings, ignored, incomplete }
  }

  /** The exceptions in `.playwerk/project.json`; a file that cannot be read has none. */
  private async exceptions(root: string): Promise<CleanupIgnore[]> {
    const state = await readProjectConfig(root)
    return state.status === 'ok' ? (state.config.cleanup?.ignore ?? []) : []
  }

  private async saveExceptions(root: string, list: CleanupIgnore[]): Promise<void> {
    const existing = await readFile(join(root, CONFIG_FILE), 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
        throw error
      },
    )
    await writeTextFile(root, CONFIG_FILE, withCleanupIgnore(existing, list))
  }

  private async rootOrThrow(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new Error('No project is open.')
    return root
  }

  /** Leaves this out of the report from now on, with the reason, in the repository. */
  async ignore(entry: CleanupIgnore): Promise<void> {
    const root = await this.rootOrThrow()
    const list = await this.exceptions(root)
    const same = (other: CleanupIgnore) =>
      other.kind === entry.kind && other.name === entry.name && other.path === entry.path
    await this.saveExceptions(root, [...list.filter((other) => !same(other)), entry])
  }

  /** Takes an exception back. */
  async unignore(entry: Pick<CleanupIgnore, 'kind' | 'name' | 'path'>): Promise<void> {
    const root = await this.rootOrThrow()
    const list = await this.exceptions(root)
    await this.saveExceptions(
      root,
      list.filter(
        (other) =>
          !(other.kind === entry.kind && other.name === entry.name && other.path === entry.path),
      ),
    )
  }

  private async variablesFile(path: string): Promise<{ root: string; rel: string; text: string }> {
    const root = await this.rootOrThrow()
    const rel = normaliseRelative(path)
    const absolute = await resolveInside(root, rel)
    return { root, rel, text: await readFile(absolute, 'utf8') }
  }

  /** What taking the variable out would change: the lines with two of context, or why it cannot be done. */
  async previewRemoval(
    path: string,
    name: string,
    line: number,
  ): Promise<{ ok: true; lines: PreviewLine[] } | { ok: false; reason: string }> {
    const { text } = await this.variablesFile(path)
    const result = removeVariable(text, name, line)
    return result.ok ? { ok: true, lines: result.preview } : { ok: false, reason: result.reason }
  }

  /** Takes the variable out of its file; the place is checked again first. */
  async removeVariable(
    path: string,
    name: string,
    line: number,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    const { root, rel, text } = await this.variablesFile(path)
    const result = removeVariable(text, name, line)
    if (!result.ok) return { ok: false, reason: result.reason }
    await writeTextFile(root, rel, result.text)
    return { ok: true }
  }
}
