import { GitCommandError, GitWriteInputError, type GitWriter } from './writer'

/**
 * Takes back one commit with a new one (`git revert --no-edit`). Only with a clean work tree (a
 * revert in the middle of other changes is a mess to untangle) and not for a merge commit (which
 * parent to keep is a decision this button cannot make). A revert that conflicts or cannot commit
 * is cancelled, so the project is left as it was.
 */
export async function revertCommit(writer: GitWriter, sha: string): Promise<string> {
  if (!/^[0-9a-f]{7,64}$/.test(sha)) throw new GitWriteInputError('Not a commit id.')
  const dirty = await writer.exec(['status', '--porcelain', '--untracked-files=no'])
  if (dirty.stdout.trim() !== '') {
    throw new GitWriteInputError('There are uncommitted changes. Commit or discard them first.')
  }
  const parents = (await writer.exec(['rev-list', '--parents', '-n', '1', sha])).stdout
    .trim()
    .split(' ')
    .slice(1)
  if (parents.length > 1) throw new GitWriteInputError('A merge commit cannot be reverted here.')
  try {
    await writer.exec(['revert', '--no-edit', sha])
  } catch (error) {
    if (error instanceof GitCommandError) {
      await writer.exec(['revert', '--abort']).catch(() => undefined)
      // A revert that only failed at the commit (no identity, a hook) has no sequence to abort and
      // leaves its changes in the work tree. The tree was clean before, so nothing of the user is lost.
      const left = await writer
        .exec(['status', '--porcelain', '--untracked-files=no'])
        .catch(() => undefined)
      if (left && left.stdout.trim() !== '') {
        await writer.exec(['reset', '--hard', 'HEAD']).catch(() => undefined)
      }
      if (/conflict/i.test(error.message)) {
        throw new GitWriteInputError('The revert conflicts with later changes and was cancelled.')
      }
    }
    throw error
  }
  return (await writer.exec(['rev-parse', 'HEAD'])).stdout.trim()
}
