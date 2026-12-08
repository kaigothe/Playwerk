import type { GitRemoteCheck } from '@shared/git-write'
import { stripCredentials } from './errors'
import { GitCommandError, GitWriteInputError, type GitWriter } from './writer'

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/** An address for a remote: no option look-alike, no line break, no `ext::` command transport. */
function checkedUrl(url: string): string {
  const trimmed = url.trim()
  if (
    trimmed === '' ||
    trimmed.length > 2048 ||
    trimmed.startsWith('-') ||
    /[\s\0]/.test(trimmed) ||
    /^ext::/i.test(trimmed)
  ) {
    throw new GitWriteInputError('This is not a valid repository address.')
  }
  return trimmed
}

/** `ls-remote --heads`: is the address reachable, and does the remote already hold branches? */
export async function checkRemote(writer: GitWriter, url: string): Promise<GitRemoteCheck> {
  const address = checkedUrl(url)
  try {
    const result = await writer.exec(['ls-remote', '--heads', '--', address], {
      timeoutMs: 20_000,
    })
    return { state: result.stdout.trim() === '' ? 'empty' : 'content' }
  } catch (error) {
    if (error instanceof GitCommandError) {
      return { state: 'unreachable', code: error.code, message: error.message }
    }
    throw error
  }
}

export interface ConnectRequest {
  name: string
  url: string
  /** Upload the current branch and make the remote its upstream (only when the remote is empty). */
  publish: boolean
  /** Set `pull.rebase=true` for this repository. */
  pullRebase: boolean
}

/**
 * Connects the repository to a remote. A remote that already has branches is only connected,
 * never written to; upload is for an empty one. Returns what happened.
 */
export async function connectRemote(
  writer: GitWriter,
  request: ConnectRequest,
): Promise<{ published: boolean; url: string }> {
  const url = checkedUrl(request.url)
  if (!NAME.test(request.name)) throw new GitWriteInputError('This is not a valid remote name.')
  const existing = (await writer.exec(['remote'])).stdout.split('\n').map((line) => line.trim())
  if (existing.includes(request.name)) {
    throw new GitWriteInputError(`A remote named “${request.name}” already exists.`)
  }
  await writer.exec(['remote', 'add', request.name, url])
  if (request.pullRebase) await writer.exec(['config', '--local', 'pull.rebase', 'true'])
  let published = false
  if (request.publish) {
    const check = await checkRemote(writer, url)
    if (check.state === 'content') {
      // Never write to a remote that has history of its own.
    } else if (check.state === 'unreachable') {
      throw new GitCommandError(check.code, check.message, null)
    } else {
      const branch = (await writer.exec(['branch', '--show-current'])).stdout.trim()
      if (!branch) throw new GitWriteInputError('There is no branch to upload (HEAD is detached).')
      await writer.exec(['push', '--set-upstream', request.name, branch])
      published = true
    }
  }
  return { published, url: stripCredentials(url) }
}
