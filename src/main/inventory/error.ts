import { isAbsolute, relative } from 'node:path'

export interface InventoryErrorInfo {
  message: string
  file?: string
  line?: number
}

/**
 * The reason an inventory could not be read, from what `ansible-inventory` printed on stderr.
 * Ansible names the file and line of a syntax error ("The error appears to be in '…': line 5,
 * column 3"); the path is made relative to the project, and paths outside it are left out.
 */
export function describeInventoryError(stderr: string, ...roots: string[]): InventoryErrorInfo {
  const root = roots[0]!
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/Warning:|^from |^\[DEPRECATION/.test(line))
  // Older Ansible: "The error appears to be in 'file': line 5"; newer: "Origin: file:5:1".
  const at =
    /error appears to be in '([^']+)': line (\d+)/i.exec(stderr) ??
    /Origin: (\S+?):(\d+):\d+/.exec(stderr)
  let file: string | undefined
  if (at) {
    const path = at[1]!
    // The project may be reached through a link (macOS: /var → /private/var): any of its names counts.
    for (const base of roots) {
      const rel = isAbsolute(path) ? relative(base, path) : path
      if (!rel.startsWith('..') && !isAbsolute(rel)) {
        file = rel
        break
      }
    }
  }
  const message =
    lines.find((line) => /error|unable|failed|invalid/i.test(line)) ??
    lines[0] ??
    'ansible-inventory failed.'
  return {
    message: message
      .replace(/^\[\w+\]:\s*/, '')
      .replaceAll(root, '.')
      .slice(0, 400),
    ...(file !== undefined && at && { file, line: Number(at[2]) }),
  }
}
