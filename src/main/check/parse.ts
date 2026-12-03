import { isAbsolute, relative } from 'node:path'
import type { Finding, FindingSeverity } from '@shared/check'

const SEVERITY: Record<string, FindingSeverity> = {
  blocker: 'error',
  critical: 'error',
  major: 'error',
  minor: 'warning',
  info: 'info',
}

/** Rule documentation lives on docs.ansible.com; anything else in the output is not passed on. */
function docUrl(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === 'docs.ansible.com'
      ? parsed.href
      : undefined
  } catch {
    return undefined
  }
}

/** A path from the tools as a path inside the project (several names for the project are possible). */
export function projectPath(path: string, roots: string[]): string | undefined {
  if (!isAbsolute(path)) return path.startsWith('..') ? undefined : path.replace(/^\.\//, '')
  for (const root of roots) {
    const rel = relative(root, path)
    if (rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)) return rel.split('\\').join('/')
  }
  return undefined
}

/**
 * The output of `ansible-lint -f json` (Code Climate). Undefined if it is not that; entries that
 * do not name a file inside the project are left out.
 */
export function parseLintJson(stdout: string, roots: string[]): Finding[] | undefined {
  // Warnings may stand in front of the list; it starts with `[{` or is `[]`.
  const start = stdout.search(/\[\s*(?:\{|\])/)
  if (start < 0) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout.slice(start))
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed)) return undefined

  const findings: Finding[] = []
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) continue
    const item = entry as Record<string, unknown>
    const location = item['location'] as
      | {
          path?: unknown
          positions?: { begin?: { line?: unknown; column?: unknown } }
          lines?: { begin?: { line?: unknown; column?: unknown } | number }
        }
      | undefined
    const path = typeof location?.path === 'string' ? projectPath(location.path, roots) : undefined
    if (path === undefined || typeof item['description'] !== 'string') continue
    // `positions.begin` has line and column; older output has `lines.begin` as a number or the same object.
    const rawBegin = location?.positions?.begin ?? location?.lines?.begin
    const begin = typeof rawBegin === 'object' && rawBegin !== null ? rawBegin : { line: rawBegin }
    const line = Number(begin.line ?? 1)
    const column = begin.column === undefined ? undefined : Number(begin.column)
    const rule = typeof item['check_name'] === 'string' ? item['check_name'] : undefined
    const url = docUrl(item['url'])
    findings.push({
      source: 'lint',
      ...(rule !== undefined && { rule }),
      severity: SEVERITY[String(item['severity'])] ?? 'warning',
      message: item['description'],
      path,
      line: Number.isFinite(line) && line > 0 ? line : 1,
      ...(column !== undefined && Number.isFinite(column) && { column }),
      ...(url !== undefined && { docUrl: url }),
    })
  }
  return findings
}

/**
 * The error of `ansible-playbook --syntax-check`. Newer Ansible: `[ERROR]: message` and
 * `Origin: file:line:column`; older: `ERROR! message` and "The error appears to be in 'file':
 * line 3, column 7". Without an error there is no finding (the check passed).
 */
export function parseSyntaxOutput(
  output: string,
  roots: string[],
  fallbackPath: string,
): Finding[] {
  const lines = output.split(/\r?\n/)
  const first = lines.findIndex((line) => /^\[ERROR\]:|^ERROR!/.test(line))
  if (first < 0) return []

  let message = lines[first]!.replace(/^\[ERROR\]:\s*|^ERROR!\s*/, '').trim()
  if (message === '') message = lines[first + 1]?.trim() ?? 'Syntax error'

  const text = lines.slice(first).join('\n')
  const origin = /Origin: (\S.*?):(\d+):(\d+)/.exec(text)
  const legacy = /error appears to be in '([^']+)': line (\d+), column (\d+)/i.exec(text)
  const at = origin ?? legacy
  const path = (at && projectPath(at[1]!, roots)) ?? fallbackPath
  return [
    {
      source: 'syntax',
      severity: 'error',
      message: message.slice(0, 500),
      path,
      line: at ? Number(at[2]) : 1,
      ...(at && { column: Number(at[3]) }),
    },
  ]
}
