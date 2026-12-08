import { rebaseRunning } from './operation-state'
import { checkedName } from './branches'
import { GitCommandError, GitWriteInputError, type GitWriter } from './writer'
import { normaliseRelative } from '../workspace/safe-path'

/** What a step of a running merge or rebase ended in. */
export type OperationResult = { status: 'done' } | { status: 'conflicts' }

export type Operation = 'merge' | 'rebase' | 'cherry-pick'

async function marker(writer: GitWriter, ref: string): Promise<boolean> {
  return writer.exec(['rev-parse', '--verify', '--quiet', ref]).then(
    () => true,
    () => false,
  )
}

/** The merge, rebase or cherry-pick that waits for the user, if any. */
export async function runningOperation(writer: GitWriter): Promise<Operation | undefined> {
  if (await marker(writer, 'MERGE_HEAD')) return 'merge'
  const rebasing = await rebaseRunning(writer.directory, async (name) => {
    const path = await writer.exec(['rev-parse', '--git-path', name]).catch(() => undefined)
    return path?.stdout.trim()
  })
  if (rebasing) return 'rebase'
  if (await marker(writer, 'CHERRY_PICK_HEAD')) return 'cherry-pick'
  return undefined
}

/** The files that still have conflicts. */
export async function unresolvedFiles(writer: GitWriter): Promise<string[]> {
  const result = await writer.exec(['diff', '--name-only', '--diff-filter=U', '-z'])
  return result.stdout.split('\0').filter(Boolean)
}

/** Tells Git a conflict is resolved: the file as it is now is added. */
export async function markResolved(writer: GitWriter, paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const rel = [...new Set(paths.map((path) => normaliseRelative(path)))]
  await writer.exec(['--literal-pathspecs', 'add', '--', ...rel])
}

/** Without opening an editor for a message: Git's own text is kept. */
const NO_EDITOR = ['-c', 'core.editor=true']

/**
 * Goes on with the merge, rebase or cherry-pick: refuses while files still have conflicts. A
 * rebase that stops again at its next commit is not a failure: the answer says `conflicts`.
 */
export async function continueOperation(writer: GitWriter): Promise<OperationResult> {
  const operation = await runningOperation(writer)
  if (!operation) throw new GitWriteInputError('Nothing is running that could be continued.')
  const open = await unresolvedFiles(writer)
  if (open.length > 0) {
    throw new GitWriteInputError(`There are still conflicts in: ${open.slice(0, 5).join(', ')}`)
  }
  try {
    if (operation === 'merge') await writer.exec([...NO_EDITOR, 'commit', '--no-edit'])
    else await writer.exec([...NO_EDITOR, operation, '--continue'])
  } catch (error) {
    if (error instanceof GitCommandError && (await unresolvedFiles(writer)).length > 0) {
      return { status: 'conflicts' }
    }
    throw error
  }
  return { status: (await runningOperation(writer)) ? 'conflicts' : 'done' }
}

/** Takes the whole merge, rebase or cherry-pick back: the project is as before it started. */
export async function abortOperation(writer: GitWriter): Promise<void> {
  const operation = await runningOperation(writer)
  if (!operation) throw new GitWriteInputError('Nothing is running that could be cancelled.')
  await writer.exec([operation, '--abort'])
}

/**
 * Merges a local branch into the current one. Only with a clean tree (tracked files), so a
 * conflict can be taken back with nothing of the user's lost. A conflict leaves the merge
 * running: the answer says `conflicts`.
 */
export async function mergeBranch(writer: GitWriter, name: string): Promise<OperationResult> {
  const target = await checkedName(writer, name)
  const current = (await writer.exec(['branch', '--show-current'])).stdout.trim()
  if (!current) throw new GitWriteInputError('There is no branch to merge into (HEAD is detached).')
  if (current === target) throw new GitWriteInputError('A branch cannot be merged into itself.')
  if (await runningOperation(writer)) {
    throw new GitWriteInputError('Another merge or rebase is still running.')
  }
  const exists = await writer
    .exec(['rev-parse', '--verify', '--quiet', `refs/heads/${target}`])
    .then(
      () => true,
      () => false,
    )
  if (!exists) throw new GitWriteInputError(`There is no branch named “${target}”.`)
  const dirty = await writer.exec(['status', '--porcelain', '--untracked-files=no'])
  if (dirty.stdout.trim() !== '') {
    throw new GitWriteInputError('There are uncommitted changes. Commit or park them first.')
  }
  try {
    await writer.exec([...NO_EDITOR, 'merge', '--no-edit', '--', target])
  } catch (error) {
    if (error instanceof GitCommandError && (await unresolvedFiles(writer)).length > 0) {
      return { status: 'conflicts' }
    }
    throw error
  }
  return { status: 'done' }
}
