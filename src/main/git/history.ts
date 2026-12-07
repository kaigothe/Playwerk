import type { BranchInfo, CommitFile, CommitInfo, RemoteInfo, StashInfo } from '@shared/git'

/** Format for `git log`: fields split by NUL, commits by the record separator. */
export const LOG_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%aI%x00%D%x00%s%x00%b%x1e'

/** Parses `git log --format=LOG_FORMAT`. `unpushed` lists commits not on the upstream yet. */
export function parseLog(output: string, unpushed: ReadonlySet<string> = new Set()): CommitInfo[] {
  const commits: CommitInfo[] = []
  for (const record of output.split('\x1e')) {
    const text = record.replace(/^\n/, '')
    if (text.trim() === '') continue
    const [
      sha = '',
      parents = '',
      author = '',
      email = '',
      date = '',
      refs = '',
      subject = '',
      ...body
    ] = text.split('\0')
    commits.push({
      sha,
      parents: parents === '' ? [] : parents.split(' '),
      author,
      email,
      date,
      subject,
      body: body.join('\0').trim(),
      refs: refs === '' ? [] : refs.split(', ').map((ref) => ref.replace(/^HEAD -> /, '')),
      unpushed: unpushed.has(sha),
    })
  }
  return commits
}

const FILE_KINDS: Record<string, CommitFile['kind']> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'type-changed',
}

/** Parses `git show --name-status -z --format=`: `M NUL path NUL`, renames `R100 NUL old NUL new NUL`. */
export function parseNameStatus(output: string): CommitFile[] {
  const fields = output.split('\0')
  const files: CommitFile[] = []
  for (let i = 0; i < fields.length; i++) {
    const status = fields[i]!.replace(/^\n+/, '')
    if (status === '') continue
    const kind = FILE_KINDS[status[0]!] ?? 'modified'
    if (status[0] === 'R' || status[0] === 'C') {
      const oldPath = fields[++i] ?? ''
      const path = fields[++i] ?? ''
      files.push({ path, kind, oldPath })
    } else {
      files.push({ path: fields[++i] ?? '', kind })
    }
  }
  return files
}

/** Format for `git for-each-ref`. */
export const BRANCH_FORMAT =
  '%(refname)%00%(objectname)%00%(HEAD)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:iso-strict)'

/** Parses `git for-each-ref refs/heads refs/remotes --format=BRANCH_FORMAT`. */
export function parseBranches(output: string): BranchInfo[] {
  const branches: BranchInfo[] = []
  for (const line of output.split('\n')) {
    if (line === '') continue
    const [ref = '', sha = '', head = '', upstream = '', track = '', date = ''] = line.split('\0')
    const remote = ref.startsWith('refs/remotes/')
    const name = ref.replace(/^refs\/(heads|remotes)\//, '')
    if (remote && name.endsWith('/HEAD')) continue
    const branch: BranchInfo = { name, remote, current: head === '*', sha, date }
    if (upstream !== '') {
      branch.upstream = upstream
      if (track === 'gone') branch.gone = true
      const ahead = /ahead (\d+)/.exec(track)
      const behind = /behind (\d+)/.exec(track)
      branch.ahead = ahead ? Number(ahead[1]) : 0
      branch.behind = behind ? Number(behind[1]) : 0
    }
    branches.push(branch)
  }
  return branches
}

/** A URL without user name and token (`https://user:token@host/x` → `https://host/x`). */
export function stripCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1')
}

/** Parses `git remote -v`. */
export function parseRemotes(output: string): RemoteInfo[] {
  const remotes = new Map<string, RemoteInfo>()
  for (const line of output.split('\n')) {
    const match = /^(\S+)\t(.+) \((fetch|push)\)$/.exec(line)
    if (!match) continue
    const [, name, url, kind] = match as unknown as [string, string, string, 'fetch' | 'push']
    const entry = remotes.get(name) ?? { name, fetchUrl: '', pushUrl: '' }
    if (kind === 'fetch') entry.fetchUrl = stripCredentials(url)
    else entry.pushUrl = stripCredentials(url)
    remotes.set(name, entry)
  }
  return [...remotes.values()]
}

/** Format for `git stash list`. */
export const STASH_FORMAT = '%gd%x00%gs%x00%cI'

export function parseStashes(output: string): StashInfo[] {
  return output
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [ref = '', message = '', date = ''] = line.split('\0')
      return { ref, message, date }
    })
}
