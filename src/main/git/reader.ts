import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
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
import { rebaseRunning } from './operation-state'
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

  /** Git and the project's place in the repository, or why there is no repository to read. */
  private async gate(): Promise<
    { git: string; prefix: string } | { status: 'no-git' } | { status: 'no-repo' }
  > {
    const git = await this.git()
    if (!git) return { status: 'no-git' }
    const prefix = await this.prefix(git)
    return prefix === undefined ? { status: 'no-repo' } : { git, prefix }
  }

  private async hasHead(git: string): Promise<boolean> {
    return (await this.run(git, ['rev-parse', '--verify', '--quiet', 'HEAD'], 4096)).exitCode === 0
  }

  async changes(): Promise<GitRead<{ changes: GitChange[] }>> {
    const gate = await this.gate()
    if ('status' in gate) return gate
    const { git, prefix } = gate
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
    const gate = await this.gate()
    if ('status' in gate) return gate
    const { git } = gate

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

  /** The text of a file in the last commit; undefined when there is none (new file, no commit yet). */
  async headText(path: string): Promise<string | undefined> {
    const rel = normaliseRelative(path)
    const gate = await this.gate()
    if ('status' in gate || !(await this.hasHead(gate.git))) return undefined
    const result = await this.run(gate.git, ['show', `HEAD:./${rel}`], DIFF_MAX_BYTES + 1)
    return result.exitCode === 0 && !result.truncated ? result.stdout : undefined
  }

  async log(
    skip = 0,
    limit = LOG_PAGE_SIZE,
    filter: { text?: string; author?: string } = {},
  ): Promise<GitRead<GitLogPage>> {
    const gate = await this.gate()
    if ('status' in gate) return gate
    const { git } = gate
    if (!(await this.hasHead(git)))
      return { status: 'ok', commits: [], hasMore: false, hasUpstream: false }

    const upstream = await this.run(git, ['rev-list', '@{u}..HEAD'], 4 * 1024 * 1024)
    const hasUpstream = upstream.exitCode === 0
    const unpushed = new Set(hasUpstream ? upstream.stdout.split('\n').filter(Boolean) : [])
    const result = await this.run(git, [
      'log',
      `-n`,
      String(limit + 1),
      '--skip',
      String(Math.max(0, Math.trunc(skip))),
      `--format=${LOG_FORMAT}`,
      // The patterns are plain text, and joined to the option so they can never be taken for one.
      ...(filter.text ? ['--regexp-ignore-case', '--fixed-strings', `--grep=${filter.text}`] : []),
      ...(filter.author
        ? ['--regexp-ignore-case', '--fixed-strings', `--author=${filter.author}`]
        : []),
    ])
    if (result.exitCode !== 0) throw new GitInputError(result.stderr.trim() || 'git log failed')
    const all = parseLog(result.stdout, unpushed)
    const commits = all.slice(0, limit)
    // A (start of a) commit id typed into the filter finds that commit, too, first in the list.
    if (skip === 0 && filter.text && /^[0-9a-f]{4,40}$/i.test(filter.text)) {
      const full = await this.run(
        git,
        ['rev-parse', '--verify', '--quiet', `${filter.text}^{commit}`],
        4096,
      )
      const sha = full.stdout.trim()
      if (full.exitCode === 0 && !commits.some((commit) => commit.sha === sha)) {
        const one = await this.run(git, ['log', '--no-walk', `--format=${LOG_FORMAT}`, sha])
        commits.unshift(...parseLog(one.stdout, unpushed))
      }
    }
    return {
      status: 'ok',
      commits,
      hasMore: all.length > limit,
      hasUpstream,
    }
  }

  private checkSha(sha: string): void {
    if (!SHA.test(sha)) throw new GitInputError('Not a commit id.')
  }

  async commitFiles(
    sha: string,
  ): Promise<GitRead<{ files: CommitFile[]; additions: number; deletions: number }>> {
    this.checkSha(sha)
    const gate = await this.gate()
    if ('status' in gate) return gate
    const { git } = gate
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
    const numbers = await this.run(git, [
      'show',
      '--numstat',
      '--format=',
      '--root',
      '-m',
      '--first-parent',
      sha,
    ])
    let additions = 0
    let deletions = 0
    for (const line of numbers.stdout.split('\n')) {
      const match = /^(\d+)\t(\d+)\t/.exec(line) // a binary file prints "-"
      if (match) {
        additions += Number(match[1])
        deletions += Number(match[2])
      }
    }
    return { status: 'ok', files: parseNameStatus(result.stdout), additions, deletions }
  }

  async commitDiff(sha: string, path: string): Promise<GitRead<{ diff: FileDiff }>> {
    this.checkSha(sha)
    const rel = normaliseRelative(path)
    if (rel === '') throw new GitInputError('A file is needed.')
    const gate = await this.gate()
    if ('status' in gate) return gate
    const { git } = gate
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

  /** "Commit n of m" of a rebase: Git keeps the numbers in files of its own folder. */
  private async rebaseProgress(git: string): Promise<{ step: number; total: number } | undefined> {
    const number = async (name: string): Promise<number | undefined> => {
      const path = await this.run(git, ['rev-parse', '--git-path', name], 4096)
      if (path.exitCode !== 0) return undefined
      const text = await readFile(resolve(this.folder, path.stdout.trim()), 'utf8').catch(
        () => undefined,
      )
      const value = Number.parseInt(text ?? '', 10)
      return Number.isFinite(value) ? value : undefined
    }
    const step = (await number('rebase-merge/msgnum')) ?? (await number('rebase-apply/next'))
    const total = (await number('rebase-merge/end')) ?? (await number('rebase-apply/last'))
    return step !== undefined && total !== undefined ? { step, total } : undefined
  }

  async overview(): Promise<GitRead<GitOverview>> {
    const gate = await this.gate()
    if ('status' in gate) return gate
    const { git } = gate
    const [branches, remotes, stashes] = await Promise.all([
      this.run(git, ['for-each-ref', `--format=${BRANCH_FORMAT}`, 'refs/heads', 'refs/remotes']),
      this.run(git, ['remote', '-v']),
      this.run(git, ['stash', 'list', `--format=${STASH_FORMAT}`]),
    ])
    // A merge, a rebase or a cherry-pick that waits for the user: its marker ref exists.
    const marker = async (ref: string) =>
      (await this.run(git, ['rev-parse', '--verify', '--quiet', ref], 4096)).exitCode === 0
    const operation = (await marker('MERGE_HEAD'))
      ? ('merge' as const)
      : (await rebaseRunning(this.folder, async (name) => {
            const path = await this.run(git, ['rev-parse', '--git-path', name], 4096)
            return path.exitCode === 0 ? path.stdout.trim() : undefined
          }))
        ? ('rebase' as const)
        : (await marker('CHERRY_PICK_HEAD'))
          ? ('cherry-pick' as const)
          : undefined
    const progress = operation === 'rebase' ? await this.rebaseProgress(git) : undefined
    return {
      status: 'ok',
      ...(operation ? { operation } : {}),
      ...(progress ? { progress } : {}),
      branches: branches.exitCode === 0 ? parseBranches(branches.stdout) : [],
      remotes: remotes.exitCode === 0 ? parseRemotes(remotes.stdout) : [],
      stashes: stashes.exitCode === 0 ? parseStashes(stashes.stdout) : [],
    }
  }
}
