import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { buildProjectDocs, type DocFile } from '@shared/docs-export/model'
import {
  renderRoleReadme,
  renderSite,
  updateReadme,
  type DocLanguage,
} from '@shared/docs-export/render'

/** Pure of Electron: used by the app and by `playwerk docs` on the command line. */

const SKIPPED = new Set([
  '.git',
  'node_modules',
  '.venv',
  '__pycache__',
  '.ansible',
  '.idea',
  '.vscode',
])
const MAX_FILES = 5000
const MAX_BYTES = 1024 * 1024

export interface ExportOptions {
  /** Bring the README of each role up to date (the part between the markers). */
  readme: boolean
  /** Write the HTML overview. */
  html: boolean
  /** Where the HTML goes: a folder inside the project (relative) or, on the command line, any folder. Default `docs/html`. */
  outDir?: string
  language: DocLanguage
  /** Write nothing; say what would change. */
  check?: boolean
}

export interface ExportResult {
  /** READMEs written (or, with `check`, that would change), relative to the project. */
  readmes: string[]
  /** HTML files written (or that would change), relative to the project when inside it. */
  html: string[]
  /** The folder of the HTML export. */
  htmlDir: string | undefined
}

async function collect(root: string): Promise<{ files: DocFile[]; readmes: Map<string, string> }> {
  const files: DocFile[] = []
  const readmes = new Map<string, string>()
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > 12 || files.length >= MAX_FILES) return
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (SKIPPED.has(entry.name)) continue
      const rel = dir === '' ? entry.name : `${dir}/${entry.name}`
      if (entry.isDirectory()) await visit(rel, depth + 1)
      else if (
        entry.isFile() &&
        (/\.ya?ml$/i.test(entry.name) || /^roles\/[^/]+\/README\.md$/.test(rel))
      ) {
        const info = await stat(join(root, rel)).catch(() => undefined)
        if (!info || info.size > MAX_BYTES) continue
        const text = await readFile(join(root, rel), 'utf8').catch(() => undefined)
        if (text === undefined) continue
        if (/\.md$/.test(rel)) readmes.set(rel, text)
        else files.push({ path: rel, text })
      }
    }
  }
  await visit('', 0)
  return { files, readmes }
}

async function put(path: string, text: string, check: boolean): Promise<boolean> {
  const before = await readFile(path, 'utf8').catch(() => undefined)
  if (before === text) return false
  if (!check) {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  return true
}

/** The role READMEs and the HTML site of the project in `root`. */
export async function exportDocs(
  root: string,
  name: string,
  options: ExportOptions,
): Promise<ExportResult> {
  const { files, readmes } = await collect(root)
  const docs = buildProjectDocs(name, files)
  const result: ExportResult = { readmes: [], html: [], htmlDir: undefined }
  const check = options.check === true

  if (options.readme) {
    for (const role of docs.roles) {
      const path = `roles/${role.name}/README.md`
      const text = updateReadme(readmes.get(path), renderRoleReadme(role, options.language))
      if (await put(join(root, path), text, check)) result.readmes.push(path)
    }
  }

  if (options.html) {
    const out = options.outDir ?? 'docs/html'
    const dir = isAbsolute(out) ? out : resolve(root, out)
    result.htmlDir = dir
    for (const [file, html] of Object.entries(renderSite(docs, options.language))) {
      if (await put(join(dir, file), html, check)) {
        const rel = relative(root, join(dir, file)).split('\\').join('/')
        result.html.push(rel.startsWith('..') ? join(dir, file) : rel)
      }
    }
  }
  return result
}
