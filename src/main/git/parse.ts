import type { GitFileState, GitStatus } from '@shared/workspace'

/** The state shown for a pair of index/work-tree letters of `git status --porcelain=v2`. */
function stateOf(xy: string): GitFileState {
  if (xy.includes('D')) return 'deleted'
  if (xy.includes('R') || xy.includes('C')) return 'renamed'
  if (xy.includes('A')) return 'added'
  return 'modified'
}

/** Marks every folder above `path` as dirty. */
function addAncestors(dirty: Set<string>, path: string): void {
  const parts = path.replace(/\/$/, '').split('/')
  for (let i = 1; i < parts.length; i++) dirty.add(parts.slice(0, i).join('/'))
}

/**
 * Parses `git status --porcelain=v2 -z --branch --ignored`. Paths are made relative to the
 * project folder: `prefix` is the project's place inside the repository (`git rev-parse
 * --show-prefix`, e.g. `infra/ansible/`, empty when the project is the repository's top), and
 * entries outside the project are dropped.
 */
export function parseGitStatus(output: string, prefix = ''): GitStatus {
  const status: GitStatus = { isRepo: true, files: {}, dirtyDirs: [] }
  const dirty = new Set<string>()

  const place = (repoPath: string): string | undefined => {
    if (prefix === '') return repoPath
    return repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : undefined
  }
  const mark = (repoPath: string, state: GitFileState) => {
    const path = place(repoPath)
    if (path === undefined || path === '') return
    status.files[path] = state
    if (state !== 'ignored') {
      dirty.add('')
      // A wholly untracked folder (listed with a trailing slash) is changed itself, too.
      if (path.endsWith('/')) dirty.add(path.slice(0, -1))
      addAncestors(dirty, path)
    }
  }

  let oid: string | undefined
  const fields = output.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const line = fields[i]!
    if (line === '') continue

    if (line.startsWith('# ')) {
      const [, key, ...rest] = line.split(' ')
      const value = rest.join(' ')
      if (key === 'branch.head') {
        if (value === '(detached)') status.detached = true
        else status.branch = value
      } else if (key === 'branch.oid' && value !== '(initial)') {
        // Git prints the commit before it says whether HEAD is detached.
        oid = value
      } else if (key === 'branch.upstream') {
        status.upstream = value
      } else if (key === 'branch.ab') {
        const match = /^\+(\d+) -(\d+)$/.exec(value)
        if (match) {
          status.ahead = Number(match[1])
          status.behind = Number(match[2])
        }
      }
      continue
    }

    const kind = line[0]
    if (kind === '1') {
      // 1 XY sub mH mI mW hH hI path
      const parts = line.split(' ')
      mark(parts.slice(8).join(' '), stateOf(parts[1] ?? ''))
    } else if (kind === '2') {
      // 2 XY sub mH mI mW hH hI Xscore path NUL origPath; the original path is the next field
      const parts = line.split(' ')
      mark(parts.slice(9).join(' '), 'renamed')
      i++
    } else if (kind === 'u') {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      mark(line.split(' ').slice(10).join(' '), 'conflicted')
    } else if (kind === '?') {
      mark(line.slice(2), 'untracked')
    } else if (kind === '!') {
      mark(line.slice(2), 'ignored')
    }
  }

  if (status.detached && oid) status.branch = oid.slice(0, 7)
  status.dirtyDirs = [...dirty].sort()
  return status
}
