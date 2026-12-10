import type { SecretFinding } from '@shared/secrets/scan'
import type { HookActionResult } from '@shared/check'
import type { GitErrorCode, GitSetupInfo, GitSetupResult, GitSetupStep } from '@shared/git-write'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitMessage } from './committer'
import { GitCommandError, GitWriteInputError, type GitWriter } from './writer'

/** The lines of the `.gitignore` for an Ansible project. */
export const GITIGNORE_LINES = [
  '*.retry',
  '.vault_pass*',
  '.venv/',
  '.ansible/',
  '__pycache__/',
  '*.pyc',
  '.DS_Store',
]

const BRANCH_ERROR = 'This is not a valid branch name.'

async function configValue(writer: GitWriter, key: string): Promise<string | undefined> {
  const result = await writer.exec(['config', '--get', key]).catch(() => undefined)
  return result?.stdout.trim() || undefined
}

async function insideRepo(writer: GitWriter, root: string): Promise<boolean> {
  // A parent folder's repository does not count: the project gets its own.
  const top = await writer.exec(['rev-parse', '--show-toplevel']).catch(() => undefined)
  if (!top) return false
  const norm = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '')
  return norm(top.stdout.trim()) === norm(await realpath(root).catch(() => root))
}

export async function setupInfo(writer: GitWriter, root: string): Promise<GitSetupInfo> {
  const hasRepo = await insideRepo(writer, root)
  const hasCommits = hasRepo
    ? await writer.exec(['rev-parse', '--verify', '--quiet', 'HEAD']).then(
        () => true,
        () => false,
      )
    : false
  const remotes = hasRepo ? (await writer.exec(['remote'])).stdout.trim() : ''
  const branch = hasRepo
    ? (
        await writer.exec(['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => undefined)
      )?.stdout.trim()
    : undefined
  return {
    defaultBranch: (await configValue(writer, 'init.defaultBranch')) ?? 'main',
    identity: await writer.identity(),
    hasRepo,
    hasCommits,
    hasRemote: remotes !== '',
    ...(branch ? { branch } : {}),
  }
}

/** Adds the lines that are missing to `.gitignore`; true when the file changed. */
export async function ensureGitignore(root: string): Promise<boolean> {
  const file = join(root, '.gitignore')
  const text = await readFile(file, 'utf8').catch(() => '')
  const have = new Set(text.split(/\r?\n/).map((line) => line.trim()))
  const missing = GITIGNORE_LINES.filter((line) => !have.has(line))
  if (missing.length === 0) return false
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lead = text === '' || text.endsWith('\n') ? '' : eol
  await writeFile(file, `${text}${lead}${missing.join(eol)}${eol}`)
  return true
}

export interface SetupRequest {
  branch: string
  message: string
  gitignore: boolean
  hook: boolean
}

export interface SetupDeps {
  /** The scanner of M2-10 over these files (relative paths). */
  scan: (paths: string[]) => Promise<SecretFinding[]>
  installHook: () => Promise<HookActionResult>
}

/**
 * Creates the repository and its first commit, step by step: `git init` on a branch of the
 * user's choice, the `.gitignore` template (only missing lines are added), the secret-scan hook,
 * and the first commit. Before that commit the scanner looks at every file that would go in; a
 * finding stops there and says what was done so far. A step that fails stops the rest and
 * reports the steps already done. Running it again skips what exists.
 */
export async function setupRepository(
  writer: GitWriter,
  root: string,
  request: SetupRequest,
  deps: SetupDeps,
): Promise<GitSetupResult> {
  const branch = request.branch.trim()
  const message = request.message.trim()
  if (message === '' || /[\r\n\0]/.test(message)) {
    throw new GitWriteInputError('The summary must be one line of text.')
  }
  if (branch === '' || branch.startsWith('-') || /[\0\r\n]/.test(branch)) {
    throw new GitWriteInputError(BRANCH_ERROR)
  }
  await writer.exec(['check-ref-format', '--branch', branch]).catch(() => {
    throw new GitWriteInputError(BRANCH_ERROR)
  })

  const steps: GitSetupStep[] = []
  let current: GitSetupStep = 'init'
  let hookNote: string | undefined
  try {
    if (!(await insideRepo(writer, root))) {
      const version = (await writer.exec(['--version'])).stdout.match(/(\d+)\.(\d+)/)
      const modern = version
        ? Number(version[1]) > 2 || (Number(version[1]) === 2 && Number(version[2]) >= 28)
        : true
      if (modern) await writer.exec(['init', '-b', branch])
      else {
        await writer.exec(['init'])
        await writer.exec(['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
      }
      steps.push('init')
    }
    current = 'gitignore'
    if (request.gitignore && (await ensureGitignore(root))) steps.push('gitignore')
    current = 'hook'
    if (request.hook) {
      const hook = await deps.installHook()
      if (hook.status === 'ok') steps.push('hook')
      else if (hook.status === 'failed') hookNote = hook.message
      else hookNote = hook.status
    }
    current = 'commit'
    const hasCommits = await writer.exec(['rev-parse', '--verify', '--quiet', 'HEAD']).then(
      () => true,
      () => false,
    )
    if (hasCommits) {
      const sha = (await writer.exec(['rev-parse', 'HEAD'])).stdout.trim()
      return { status: 'done', steps, sha, ...(hookNote ? { hookNote } : {}) }
    }
    // What `add -A` would take in: everything that is not ignored.
    const listed = await writer.exec(['ls-files', '-z', '--others', '--exclude-standard'])
    const files = listed.stdout.split('\0').filter(Boolean)
    const findings: SecretFinding[] = []
    for (let i = 0; i < files.length; i += 500) {
      findings.push(...(await deps.scan(files.slice(i, i + 500))))
    }
    if (findings.length > 0) {
      return { status: 'secrets', steps, findings, ...(hookNote ? { hookNote } : {}) }
    }
    await writer.exec(['add', '-A'])
    await writer.exec(['commit', '--allow-empty', '-F', '-'], {
      stdin: commitMessage(message, ''),
    })
    steps.push('commit')
    const sha = (await writer.exec(['rev-parse', 'HEAD'])).stdout.trim()
    return { status: 'done', steps, sha, ...(hookNote ? { hookNote } : {}) }
  } catch (error) {
    if (error instanceof GitWriteInputError) throw error
    const code: GitErrorCode = error instanceof GitCommandError ? error.code : 'unknown'
    return {
      status: 'failed',
      steps,
      failed: current,
      code,
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
