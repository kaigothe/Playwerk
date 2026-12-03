import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseDocComments } from '@shared/doc-comments'

/** Documentation of one variable, from the `#|` lines above it. */
export interface VariableDoc {
  markdown: string
  /** Relative to the project. */
  path: string
  /** 1-based line of the variable. */
  line: number
}

const SKIPPED = new Set(['.git', 'node_modules', '.venv', '__pycache__', '.playwerk'])
const MAX_FILES = 2000
const MAX_BYTES = 1024 * 1024
/** A project with an enormous amount of documentation does not fill the window's memory. */
const MAX_TOTAL_CHARS = 2 * 1024 * 1024

/**
 * The documented variables of a project, by name. A name documented in several places keeps the
 * first one in path order, so the answer is the same every time.
 */
export async function buildVariableDocs(root: string): Promise<Record<string, VariableDoc>> {
  const files: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 10 || files.length >= MAX_FILES) return
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (SKIPPED.has(entry.name)) continue
      const rel = dir === '' ? entry.name : `${dir}/${entry.name}`
      if (entry.isDirectory()) await walk(rel, depth + 1)
      else if (entry.isFile() && /\.ya?ml$/i.test(entry.name)) files.push(rel)
      if (files.length >= MAX_FILES) return
    }
  }
  await walk('', 0)

  // A map: a variable may be called `constructor` or `__proto__`, which an object would take for its own.
  const docs = new Map<string, VariableDoc>()
  let total = 0
  for (const path of files) {
    const info = await stat(join(root, path)).catch(() => undefined)
    if (!info || info.size > MAX_BYTES) continue
    const text = await readFile(join(root, path), 'utf8').catch(() => '')
    // An encrypted file has no documentation to read.
    if (text.startsWith('$ANSIBLE_VAULT;')) continue
    for (const block of parseDocComments(text)) {
      if (docs.has(block.key)) continue
      total += block.markdown.length
      if (total > MAX_TOTAL_CHARS) return Object.fromEntries(docs)
      docs.set(block.key, { markdown: block.markdown, path, line: block.keyLine })
    }
  }
  return Object.fromEntries(docs)
}
