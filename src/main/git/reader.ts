import type { Controller } from '../bridge/controller'
import {
  DIFF_MAX_BYTES,
  LOG_PAGE_SIZE,
  type CommitFile,
  type FileDiff,
  type GitChange,
  type GitLogPage,
  type GitOverview,
  type GitRead,
} from '@shared/git'
import { normaliseRelative } from '../workspace/safe-path'
import { parseChanges } from './changes'
import { parseDiff } from './diff'
import {
  BRANCH_FORMAT,
  LOG_FORMAT,
  STASH_FORMAT,
  parseBranches,
  parseLog,
  parseNameStatus,
  parseRemotes,
  parseStashes,
} from './history'

const SHA = /^[0-9a-f]{7,64}$/

export class GitInputError extends Error {}

/**
 * Every reading Git question of the Git view, through the controller. The commands are fixed:
 * the window only names a path or a commit, and both are checked here. `--no-optional-locks`
 * keeps a read from making a commit of the user fail; `--literal-pathspecs` makes `*` and `[`
 * in a file name plain characters.
 */
export class GitReader {
  constructor(
    private readonly controller: Controller,
    private readonly folder: string,
  ) {}

  private async git(): Promise<string | undefined> {
    return this.controller.which('git')
  }

  private async run(git: string, args: string[], maxBytes = 16 * 1024 * 1024) {
    return this.controller.run(
      git,
      ['--no-optional-locks', '--literal-pathspecs', '-C', this.folder, ...args],
      { timeoutMs: 30_000, maxCapturedBytes: maxBytes },
    )
  }

  /** The project's place inside the repository; undefined outside a repository. */
  private async prefix(git: string): Promise<string | undefined> {
    const result = await this.run(git, ['rev-parse', '--show-prefix'], 64 * 1024)
    return result.exitCode === 0 ? result.stdout.trim() : undefined
  }

  private async hasHead(git: string): Promise<boolean> {
    return (await this.run(git, ['rev-parse', '--verify', '--quiet', 'HEAD'], 4096)).exitCode === 0
  }

  async changes(): Promise<GitRead<{ changes: GitChange[] }>> {
    const git = await this.git()
    const prefix = git ? await this.prefix(git) : undefined
    if (!git || prefix === undefined) return { status: 'no-repo' }
    const result = await this.run(git, [
      'status',
      '--porcelain=v2',
      '-z',
      '--untracked-files=all',
      '--',
      '.',
    ])
    if (result.exitCode !== 0) return { status: 'no-repo' }
    return { status: 'ok', changes: parseChanges(result.stdout, prefix) }
  }

  /** The change of one file against `HEAD` (index and work tree together). */
  async diff(path: string): Promise<GitRead<{ diff: FileDiff }>> {
    const rel = normaliseRelative(path)
    if (rel === '') throw new GitInputError('A file is needed.')
    const git = await this.git()
    if (!git || (await this.prefix(git)) === undefined) return { status: 'no-repo' }

    const tracked =
      (await this.run(git, ['ls-files', '--error-unmatch', '--', rel], 4096)).exitCode === 0
    const limit = DIFF_MAX_BYTES + 1
    const options = ['diff', '--no-color', '--no-ext-diff', '-U3']
    let result
    if (!tracked) {
      // Exit code 1 only says "there is a difference".
      result = await this.run(git, [...options, '--no-index', '--', '/dev/null', rel], limit)
    } else if (await this.hasHead(git)) {
      result = await this.run(git, [...options, 'HEAD', '--', rel], limit)
    } else {
      result = await this.run(git, [...options, '--cached', '--', rel], limit)
    }
    if (result.truncated) return { status: 'ok', diff: { status: 'too-large' } }
    if (result.exitCode !== 0 && !(result.exitCode === 1 && !tracked)) {
      throw new GitInputError(result.stderr.trim() || 'git diff failed')
    }
    return { status: 'ok', diff: parseDiff(result.stdout) }
  }

  async log(skip = 0): Promise<GitRead<GitLogPage>> {
    const git = await this.git()
    if (!git || (await this.prefix(git)) === undefined) return { status: 'no-repo' }
    if (!(await this.hasHead(git)))
      return { status: 'ok', commits: [], hasMore: false, hasUpstream: false }

    const upstream = await this.run(git, ['rev-list', '@{u}..HEAD'], 4 * 1024 * 1024)
    const hasUpstream = upstream.exitCode === 0
    const unpushed = new Set(hasUpstream ? upstream.stdout.split('\n').filter(Boolean) : [])
    const result = await this.run(git, [
      'log',
      `-n`,
      String(LOG_PAGE_SIZE + 1),
      '--skip',
      String(Math.max(0, Math.trunc(skip))),
      `--format=${LOG_FORMAT}`,
    ])
    if (result.exitCode !== 0) throw new GitInputError(result.stderr.trim() || 'git log failed')
    const all = parseLog(result.stdout, unpushed)
    return {
      status: 'ok',
      commits: all.slice(0, LOG_PAGE_SIZE),
      hasMore: all.length > LOG_PAGE_SIZE,
      hasUpstream,
    }
  }

  private checkSha(sha: string): void {
    if (!SHA.test(sha)) throw new GitInputError('Not a commit id.')
  }

  async commitFiles(sha: string): Promise<GitRead<{ files: CommitFile[] }>> {
    this.checkSha(sha)
    const git = await this.git()
    if (!git || (await this.prefix(git)) === undefined) return { status: 'no-repo' }
    // --root: the first commit has no parent; -m --first-parent: a merge is shown against its first parent.
    const result = await this.run(git, [
      'show',
      '--name-status',
      '-z',
      '--format=',
      '--root',
      '-m',
      '--first-parent',
      sha,
    ])
    if (result.exitCode !== 0) throw new GitInputError(result.stderr.trim() || 'git show failed')
    return { status: 'ok', files: parseNameStatus(result.stdout) }
  }

  async commitDiff(sha: string, path: string): Promise<GitRead<{ diff: FileDiff }>> {
    this.checkSha(sha)
    const rel = normaliseRelative(path)
    if (rel === '') throw new GitInputError('A file is needed.')
    const git = await this.git()
    if (!git || (await this.prefix(git)) === undefined) return { status: 'no-repo' }
    const result = await this.run(
      git,
      [
        'show',
        '--no-color',
        '--no-ext-diff',
        '-U3',
        '--format=',
        '--root',
        '-m',
        '--first-parent',
        sha,
        '--',
        rel,
      ],
      DIFF_MAX_BYTES + 1,
    )
    if (result.truncated) return { status: 'ok', diff: { status: 'too-large' } }
    if (result.exitCode !== 0) throw new GitInputError(result.stderr.trim() || 'git show failed')
    return { status: 'ok', diff: parseDiff(result.stdout) }
  }

  async overview(): Promise<GitRead<GitOverview>> {
    const git = await this.git()
    if (!git || (await this.prefix(git)) === undefined) return { status: 'no-repo' }
    const [branches, remotes, stashes] = await Promise.all([
      this.run(git, ['for-each-ref', `--format=${BRANCH_FORMAT}`, 'refs/heads', 'refs/remotes']),
      this.run(git, ['remote', '-v']),
      this.run(git, ['stash', 'list', `--format=${STASH_FORMAT}`]),
    ])
    return {
      status: 'ok',
      branches: branches.exitCode === 0 ? parseBranches(branches.stdout) : [],
      remotes: remotes.exitCode === 0 ? parseRemotes(remotes.stdout) : [],
      stashes: stashes.exitCode === 0 ? parseStashes(stashes.stdout) : [],
    }
  }
}
