import { execFileSync } from 'node:child_process'

/*
 * Developer Certificate of Origin check (M5-07.1): every commit of a contribution carries a
 * `Signed-off-by: Name <email>` line (`git commit -s`). Merge commits are not checked.
 *
 * In CI: `node config/dco.ts <base> <head>` checks the commits in base..head; exit 1 and a list of
 * the commits without a sign-off when one is missing.
 */

export interface CommitInfo {
  sha: string
  subject: string
  /** Number of parents: more than one is a merge commit. */
  parents: number
  message: string
}

const SIGNED_OFF = /^Signed-off-by: .+ <[^<>\s]+@[^<>\s]+>\s*$/m

/** The commits that need a sign-off and do not have one. */
export function commitsWithoutSignoff(commits: CommitInfo[]): CommitInfo[] {
  return commits.filter((commit) => commit.parents <= 1 && !SIGNED_OFF.test(commit.message))
}

const SEPARATOR = '\u001e'
const FIELD = '\u001f'

function readCommits(range: string): CommitInfo[] {
  const output = execFileSync(
    'git',
    ['log', `--format=%H${FIELD}%P${FIELD}%B${SEPARATOR}`, range],
    {
      encoding: 'utf8',
    },
  )
  return output
    .split(SEPARATOR)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const [sha = '', parents = '', message = ''] = entry.split(FIELD)
      return {
        sha,
        parents: parents.trim() === '' ? 0 : parents.trim().split(' ').length,
        subject: message.split('\n')[0] ?? '',
        message,
      }
    })
}

if (process.argv[1] === import.meta.filename) {
  const [base, head] = process.argv.slice(2)
  if (!base || !head) {
    console.error('Usage: node config/dco.ts <base> <head>')
    process.exit(2)
  }
  const missing = commitsWithoutSignoff(readCommits(`${base}..${head}`))
  if (missing.length > 0) {
    console.error('These commits have no "Signed-off-by" line (use `git commit -s`):')
    for (const commit of missing) console.error(`  ${commit.sha.slice(0, 10)}  ${commit.subject}`)
    console.error(
      '\nSee CONTRIBUTING.md, "Sign your commits". To fix the last commit: git commit --amend -s',
    )
    process.exit(1)
  }
  console.log('All commits are signed off.')
}
