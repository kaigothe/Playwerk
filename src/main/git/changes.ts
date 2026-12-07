import type { ChangeKind, GitChange } from '@shared/git'

/** The kind for the letters of one `XY` pair: the first that is not `.` decides. */
function kindOf(xy: string): ChangeKind {
  const letter = xy[0] !== '.' ? xy[0] : xy[1]
  if (letter === 'A') return 'added'
  if (letter === 'D') return 'deleted'
  if (letter === 'R' || letter === 'C') return 'renamed'
  return 'modified'
}

/**
 * Parses `git status --porcelain=v2 -z --untracked-files=all` into a list of changes. `prefix` is
 * the project's place inside the repository (`git rev-parse --show-prefix`); entries outside the
 * project are dropped and paths made relative to it.
 */
export function parseChanges(output: string, prefix = ''): GitChange[] {
  const changes: GitChange[] = []
  const place = (repoPath: string): string | undefined => {
    if (prefix === '') return repoPath
    return repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : undefined
  }
  const fields = output.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const line = fields[i]!
    if (line === '' || line.startsWith('# ')) continue
    const kind = line[0]
    if (kind === '1') {
      // 1 XY sub mH mI mW hH hI path
      const parts = line.split(' ')
      const xy = parts[1] ?? '..'
      const path = place(parts.slice(8).join(' '))
      if (path)
        changes.push({ path, kind: kindOf(xy), staged: xy[0] !== '.', unstaged: xy[1] !== '.' })
    } else if (kind === '2') {
      // 2 XY sub mH mI mW hH hI Xscore path NUL origPath
      const parts = line.split(' ')
      const xy = parts[1] ?? '..'
      const path = place(parts.slice(9).join(' '))
      const oldPath = place(fields[++i] ?? '')
      if (path) {
        changes.push({
          path,
          kind: 'renamed',
          ...(oldPath ? { oldPath } : {}),
          staged: xy[0] !== '.',
          unstaged: xy[1] !== '.',
        })
      }
    } else if (kind === 'u') {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      const path = place(line.split(' ').slice(10).join(' '))
      if (path) changes.push({ path, kind: 'conflicted', staged: false, unstaged: true })
    } else if (kind === '?') {
      const path = place(line.slice(2))
      if (path) changes.push({ path, kind: 'untracked', staged: false, unstaged: true })
    }
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path))
}
