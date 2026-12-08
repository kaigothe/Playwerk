import type { BranchInfo } from '@shared/git'

export interface BranchEntry {
  /** The name to switch to: for a branch that exists only on a remote, without the remote's name. */
  name: string
  current: boolean
  /** Exists only on a remote. */
  remoteOnly: boolean
  date: string
  /** The default branch, which cannot be deleted. */
  isDefault: boolean
}

export interface BranchGroups {
  standard: BranchEntry[]
  recent: BranchEntry[]
  other: BranchEntry[]
}

const DEFAULTS = new Set(['main', 'master'])
const RECENT = 5

/**
 * Sorts the branches into the groups of the menu: the default ones, the five last used (by the
 * date of their newest commit) and everything else. A remote branch with a local counterpart is
 * not listed twice; `origin/HEAD` is not a branch. The filter is a case-insensitive substring.
 */
export function groupBranches(branches: BranchInfo[], filter: string): BranchGroups {
  const local = new Set(branches.filter((branch) => !branch.remote).map((branch) => branch.name))
  const entries: BranchEntry[] = []
  const seen = new Set<string>()
  for (const branch of branches) {
    const name = branch.remote ? branch.name.replace(/^[^/]+\//, '') : branch.name
    if (branch.remote && (name === 'HEAD' || local.has(name) || seen.has(name))) continue
    seen.add(name)
    entries.push({
      name,
      current: branch.current,
      remoteOnly: branch.remote,
      date: branch.date,
      isDefault: DEFAULTS.has(name),
    })
  }
  const wanted = filter.trim().toLowerCase()
  const visible = entries.filter((entry) => entry.name.toLowerCase().includes(wanted))
  const byDate = (a: BranchEntry, b: BranchEntry) => b.date.localeCompare(a.date)
  const standard = visible.filter((entry) => entry.isDefault).sort(byDate)
  const rest = visible.filter((entry) => !entry.isDefault).sort(byDate)
  const recent = rest.filter((entry) => !entry.remoteOnly).slice(0, RECENT)
  return { standard, recent, other: rest.filter((entry) => !recent.includes(entry)) }
}
