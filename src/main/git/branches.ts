import { GitCommandError, GitWriteInputError, type GitWriter } from './writer'

/** What happens to open changes when the branch is switched. */
export type SwitchChanges = 'park' | 'carry'

const PARK_PREFIX = 'playwerk:'

/** A branch name Git accepts, checked by Git itself (`check-ref-format --branch`). */
export async function checkedName(writer: GitWriter, name: string): Promise<string> {
  const trimmed = name.trim()
  if (
    trimmed === '' ||
    trimmed.startsWith('-') ||
    trimmed.includes('@{') ||
    /[\0\r\n]/.test(trimmed)
  ) {
    throw new GitWriteInputError('This is not a valid branch name.')
  }
  try {
    await writer.exec(['check-ref-format', '--branch', trimmed])
  } catch (error) {
    if (error instanceof GitCommandError) {
      throw new GitWriteInputError('This is not a valid branch name.')
    }
    throw error
  }
  return trimmed
}

async function currentBranch(writer: GitWriter): Promise<string | undefined> {
  const result = await writer.exec(['branch', '--show-current'])
  return result.stdout.trim() || undefined
}

async function isDirty(writer: GitWriter): Promise<boolean> {
  return (
    (await writer.exec(['status', '--porcelain', '--untracked-files=all'])).stdout.trim() !== ''
  )
}

/** The stashes Playwerk made when it parked changes: ref and branch they belong to. */
async function parked(writer: GitWriter): Promise<{ ref: string; branch: string }[]> {
  const list = await writer.exec(['stash', 'list', '--format=%gd%x00%gs'])
  const found: { ref: string; branch: string }[] = []
  for (const line of list.stdout.split('\n')) {
    const [ref = '', message = ''] = line.split('\0')
    const at = message.indexOf(PARK_PREFIX)
    if (ref !== '' && at >= 0) found.push({ ref, branch: message.slice(at + PARK_PREFIX.length) })
  }
  return found
}

/**
 * Switches to a local branch, or to a branch that exists only on a remote (Git then creates the
 * local one with the remote as upstream). Open changes are either parked in a stash named after
 * the branch they were made on, or carried along, which Git allows only without a conflict. With
 * a clean tree `changes` makes no difference. A switch that fails brings parked changes back.
 */
export async function switchBranch(
  writer: GitWriter,
  name: string,
  changes: SwitchChanges,
): Promise<void> {
  const target = await checkedName(writer, name)
  const from = await currentBranch(writer)
  if (from === target) return
  const park = changes === 'park' && (await isDirty(writer))
  if (park) {
    await writer.exec([
      'stash',
      'push',
      '--include-untracked',
      '-m',
      `${PARK_PREFIX}${from ?? 'HEAD'}`,
    ])
  }
  try {
    await writer.exec(['switch', target, '--'])
  } catch (error) {
    if (park) await writer.exec(['stash', 'pop']).catch(() => undefined)
    if (
      error instanceof GitCommandError &&
      /would be overwritten|local changes/i.test(error.message)
    ) {
      throw new GitWriteInputError(
        'The changes would be overwritten by the switch. Park them or commit them first.',
      )
    }
    throw error
  }
}

/** A new branch from the current state; open changes stay where they are. */
export async function createBranch(writer: GitWriter, name: string): Promise<void> {
  const target = await checkedName(writer, name)
  try {
    await writer.exec(['switch', '-c', target, '--'])
  } catch (error) {
    if (error instanceof GitCommandError && /already exists/i.test(error.message)) {
      throw new GitWriteInputError(`A branch named “${target}” already exists.`)
    }
    throw error
  }
}

/** The branch Playwerk will not delete or rename away: the current one and the default one. */
async function protectedBranches(writer: GitWriter): Promise<Set<string>> {
  const names = new Set<string>()
  const current = await currentBranch(writer)
  if (current) names.add(current)
  const head = await writer
    .exec(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
    .catch(() => undefined)
  const remoteDefault = head?.stdout.trim().replace(/^origin\//, '')
  if (remoteDefault) names.add(remoteDefault)
  const configured = await writer
    .exec(['config', '--get', 'init.defaultBranch'])
    .catch(() => undefined)
  const first = configured?.stdout.trim()
  if (first) names.add(first)
  names.add('main')
  names.add('master')
  return names
}

export async function renameBranch(writer: GitWriter, from: string, to: string): Promise<void> {
  const source = await checkedName(writer, from)
  const target = await checkedName(writer, to)
  if (source === target) return
  if ((await protectedBranches(writer)).has(source) && source !== (await currentBranch(writer))) {
    throw new GitWriteInputError('The default branch cannot be renamed.')
  }
  try {
    await writer.exec(['branch', '-m', source, target])
  } catch (error) {
    if (error instanceof GitCommandError && /already exists/i.test(error.message)) {
      throw new GitWriteInputError(`A branch named “${target}” already exists.`)
    }
    throw error
  }
}

/**
 * Deletes a local branch. The current and the default branch are protected. A branch that is not
 * merged is deleted only with `force` (`-D`); without it the error starts with `not-merged:` so
 * the window can ask.
 */
export async function deleteBranch(writer: GitWriter, name: string, force: boolean): Promise<void> {
  const target = await checkedName(writer, name)
  if ((await protectedBranches(writer)).has(target)) {
    throw new GitWriteInputError('The current branch and the default branch cannot be deleted.')
  }
  try {
    await writer.exec(['branch', force ? '-D' : '-d', target])
  } catch (error) {
    if (error instanceof GitCommandError && /not fully merged/i.test(error.message)) {
      throw new GitWriteInputError(
        `not-merged: “${target}” has commits that are on no other branch.`,
      )
    }
    throw error
  }
}

/** The branches that have changes parked on them, for the offer after a switch. */
export async function parkedBranches(writer: GitWriter): Promise<string[]> {
  return [...new Set((await parked(writer)).map((each) => each.branch))]
}

/**
 * Brings back the newest changes parked on the current branch (`stash pop`). A conflict keeps the
 * stash and says so; the work tree is then cleaned up to what it was.
 */
export async function restoreParked(writer: GitWriter): Promise<void> {
  const branch = await currentBranch(writer)
  const mine = (await parked(writer)).find((each) => each.branch === (branch ?? 'HEAD'))
  if (!mine) throw new GitWriteInputError('Nothing is parked on this branch.')
  if (await isDirty(writer)) {
    throw new GitWriteInputError('There are open changes. Commit or park them first.')
  }
  try {
    await writer.exec(['stash', 'pop', mine.ref])
  } catch (error) {
    if (error instanceof GitCommandError) {
      // The tree was clean before, so whatever the failed pop left in it is only its own debris.
      await writer.exec(['reset', '--hard', 'HEAD']).catch(() => undefined)
      await writer.exec(['clean', '-fd']).catch(() => undefined)
      throw new GitWriteInputError(
        'The parked changes do not fit onto this branch any more; they stay parked.',
      )
    }
    throw error
  }
}
