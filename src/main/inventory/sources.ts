import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, normalize, relative } from 'node:path'

/** `inventory = a, b` in the `[defaults]` section of an ansible.cfg. */
export function inventoriesFromAnsibleCfg(text: string): string[] {
  let inDefaults = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue
    const section = /^\[(.+)\]$/.exec(line)
    if (section) {
      inDefaults = section[1] === 'defaults'
      continue
    }
    const pair = inDefaults ? /^(?:inventory|hostfile)\s*[=:]\s*(.*)$/.exec(line) : null
    if (pair) {
      return pair[1]!
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
    }
  }
  return []
}

/** A path from the project's files as a path inside the project, or undefined if it leads out. */
export function insideProject(root: string, path: string): string | undefined {
  const rel = normalize(isAbsolute(path) ? relative(root, path) : path)
  if (rel === '' || rel === '.' || rel.startsWith('..') || isAbsolute(rel)) return undefined
  return rel.split('\\').join('/')
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  )
}

/**
 * The inventories of a project: the one in `.playwerk/project.json`, those named in
 * `ansible.cfg`, and those at the usual places (found by the project scan), without doubles.
 * Only paths inside the project that exist.
 */
export async function discoverInventorySources(
  root: string,
  configured: string | undefined,
  usual: string[],
): Promise<{ sources: string[]; preferred: string | undefined }> {
  const cfg = await readFile(join(root, 'ansible.cfg'), 'utf8').catch(() => '')
  const fromCfg = inventoriesFromAnsibleCfg(cfg)
  const ordered: string[] = []
  const preferred: string[] = []
  for (const [list, prefer] of [
    [configured ? [configured] : [], true],
    [fromCfg, true],
    [usual, false],
  ] as const) {
    for (const entry of list) {
      const rel = insideProject(root, entry)
      if (rel === undefined || ordered.includes(rel) || !(await exists(join(root, rel)))) continue
      ordered.push(rel)
      if (prefer) preferred.push(rel)
    }
  }
  return { sources: ordered, preferred: preferred[0] }
}
