import type { GitProgress } from '@shared/git-write'
import { restoreParked } from './branches'
import { GitWriteInputError, type GitWriter } from './writer'

export interface SyncOptions {
  signal?: AbortSignal
  onProgress?: (progress: GitProgress) => void
}

const LONG = 10 * 60_000

async function currentBranch(writer: GitWriter): Promise<string | undefined> {
  return (await writer.exec(['branch', '--show-current'])).stdout.trim() || undefined
}

export async function fetchRemotes(writer: GitWriter, options: SyncOptions): Promise<void> {
  await writer.exec(['fetch', '--prune', '--progress'], { ...options, timeoutMs: LONG })
}

/**
 * Pull as a rebase, unless the user has set `pull.rebase=false` in their Git configuration
 * (then as a merge, as they asked). Open changes to tracked files are not carried silently
 * (`--autostash`): without `park` the call refuses with `dirty:`, with `park` they are put aside
 * for the pull and brought back afterwards; if they no longer fit they stay parked.
 */
export async function pullRemote(
  writer: GitWriter,
  options: SyncOptions & { park: boolean },
): Promise<void> {
  const branch = await currentBranch(writer)
  if (!branch) throw new GitWriteInputError('There is no branch to pull into (HEAD is detached).')
  const dirty =
    (await writer.exec(['status', '--porcelain', '--untracked-files=no'])).stdout.trim() !== ''
  if (dirty && !options.park) {
    throw new GitWriteInputError('dirty: There are uncommitted changes.')
  }
  const explicitMerge =
    (
      await writer.exec(['config', '--get', 'pull.rebase']).catch(() => undefined)
    )?.stdout.trim() === 'false'
  if (dirty) {
    await writer.exec(['stash', 'push', '--include-untracked', '-m', `playwerk:${branch}`])
  }
  await writer.exec(
    ['pull', explicitMerge ? '--no-rebase' : '--rebase', '--no-edit', '--progress'],
    { ...options, timeoutMs: LONG },
  )
  // A pull that stops in a conflict throws above and leaves the changes parked.
  if (dirty) await restoreParked(writer).catch(() => undefined)
}

/**
 * Push of the current branch. Without an upstream the branch is published (`push -u`) to the only
 * remote, or to `origin`. Never forced: a rejected push says so and the answer is a pull.
 */
export async function pushBranch(writer: GitWriter, options: SyncOptions): Promise<void> {
  const branch = await currentBranch(writer)
  if (!branch) throw new GitWriteInputError('There is no branch to push (HEAD is detached).')
  const upstream = await writer
    .exec(['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${branch}@{u}`])
    .then((result) => result.stdout.trim())
    .catch(() => undefined)
  if (upstream) {
    await writer.exec(['push', '--progress'], { ...options, timeoutMs: LONG })
    return
  }
  const remotes = (await writer.exec(['remote'])).stdout.split('\n').filter(Boolean)
  const remote = remotes.includes('origin') ? 'origin' : remotes[0]
  if (!remote) throw new GitWriteInputError('There is no remote to push to.')
  await writer.exec(['push', '--progress', '--set-upstream', remote, branch], {
    ...options,
    timeoutMs: LONG,
  })
}
