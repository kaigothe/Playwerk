import type { GitWriter } from './writer'
import { GitCommandError, GitWriteInputError } from './writer'
import { normaliseRelative } from '../workspace/safe-path'

export interface CommitRequest {
  /** The files that go into the commit; for a rename the old and the new path. */
  paths: string[]
  subject: string
  body: string
  /** Replaces the last commit instead of adding one; only while that one is not pushed. */
  amend: boolean
}

const MAX_SUBJECT = 500
const MAX_BODY = 20_000

/** The message as Git wants it: subject, a blank line, the body. */
export function commitMessage(subject: string, body: string): string {
  const head = subject.trim()
  const rest = body.replace(/\s+$/, '').replace(/^\n+/, '')
  return rest === '' ? `${head}\n` : `${head}\n\n${rest}\n`
}

async function isHeadUnpushed(writer: GitWriter): Promise<boolean> {
  const head = (await writer.exec(['rev-parse', 'HEAD'])).stdout.trim()
  try {
    const unpushed = await writer.exec(['rev-list', '@{u}..HEAD'])
    return unpushed.stdout.split('\n').includes(head)
  } catch {
    return true // no upstream: nothing has been pushed from this branch
  }
}

/**
 * `add -A` for the paths. The old name of a rename that is already staged matches nothing any
 * more and makes Git refuse the whole call: then each path is added alone and such a path is
 * skipped (the commit with the path list takes it from the index).
 */
async function stage(writer: GitWriter, paths: string[]): Promise<void> {
  try {
    await writer.exec(['--literal-pathspecs', 'add', '-A', '--', ...paths])
  } catch (error) {
    if (!(error instanceof GitCommandError) || !/did not match any files/.test(error.message)) {
      throw error
    }
    for (const path of paths) {
      await writer.exec(['--literal-pathspecs', 'add', '-A', '--', path]).catch((each: unknown) => {
        if (!(each instanceof GitCommandError) || !/did not match any files/.test(each.message)) {
          throw each
        }
      })
    }
  }
}

/**
 * Commits exactly the given files (M6-06): they are added (`add -A` so deletions and renames are
 * taken, too) and then committed with the path list, which leaves everything the user has staged
 * for other files alone. The message goes in through stdin. Hooks run as for any commit; the
 * answer of a refusing hook is in the error.
 */
export async function commitFiles(writer: GitWriter, request: CommitRequest): Promise<string> {
  const subject = request.subject.trim()
  if (subject === '' || /[\r\n\0]/.test(subject) || subject.length > MAX_SUBJECT) {
    throw new GitWriteInputError('The summary must be one line of text.')
  }
  if (request.body.length > MAX_BODY || request.body.includes('\0')) {
    throw new GitWriteInputError('The description is too long.')
  }
  const paths = [...new Set(request.paths.map((path) => normaliseRelative(path)))]
  if (paths.some((path) => path === '' || path === '.git' || path.startsWith('.git/'))) {
    throw new GitWriteInputError('Not a file of the project.')
  }
  if (paths.length === 0 && !request.amend) throw new GitWriteInputError('No file chosen.')
  if (request.amend && !(await isHeadUnpushed(writer))) {
    throw new GitWriteInputError('The last commit is already pushed.')
  }

  if (paths.length > 0) await stage(writer, paths)
  await writer.exec(
    [
      '--literal-pathspecs',
      'commit',
      ...(request.amend ? ['--amend'] : []),
      '--only',
      '-F',
      '-',
      ...(paths.length > 0 ? ['--', ...paths] : []),
    ],
    { stdin: commitMessage(subject, request.body) },
  )
  return (await writer.exec(['rev-parse', 'HEAD'])).stdout.trim()
}

/**
 * Takes back the last commit but keeps its changes staged (`reset --soft HEAD~1`), as long as it
 * is not pushed. The first commit of a repository has no parent: HEAD is then removed.
 */
export async function undoLastCommit(writer: GitWriter): Promise<void> {
  if (!(await isHeadUnpushed(writer))) {
    throw new GitWriteInputError('The last commit is already pushed.')
  }
  const parent = await writer.exec(['rev-parse', '--verify', '--quiet', 'HEAD~1']).then(
    () => true,
    () => false,
  )
  if (parent) await writer.exec(['reset', '--soft', 'HEAD~1'])
  else await writer.exec(['update-ref', '-d', 'HEAD'])
}
