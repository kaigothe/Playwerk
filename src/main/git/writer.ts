import type { GitErrorCode, GitIdentity, GitIdentityScope, GitProgress } from '@shared/git-write'
import type { Controller, RunResult } from '../bridge/controller'
import { classifyGitError, parseProgress, redactCredentials } from './errors'

/** A Git command that failed: `code` for the translation, texts without credentials. */
export class GitCommandError extends Error {
  constructor(
    readonly code: GitErrorCode,
    message: string,
    readonly exitCode: number | null,
  ) {
    super(message)
    this.name = 'GitCommandError'
  }
}

/** The Git command in an argument list, after global options such as `-c name=value`. */
function subcommand(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-c' || args[i] === '-C') i++
    else if (!args[i]!.startsWith('-')) return args[i]
  }
  return undefined
}

export class GitWriteInputError extends Error {}

export interface ExecOptions {
  stdin?: string
  signal?: AbortSignal
  onProgress?: (progress: GitProgress) => void
  timeoutMs?: number
}

/**
 * Every command that changes a repository goes through one queue per project: two at the same
 * time would meet at `index.lock`. The environment keeps Git from ever waiting for an input
 * (`GIT_TERMINAL_PROMPT=0`) and makes its messages readable by the error mapping (`LC_ALL=C`).
 * Credentials come only from what is already set up (SSH agent, credential helper).
 */
export class GitWriter {
  private tail: Promise<unknown> = Promise.resolve()
  private pending = 0
  private readonly listeners = new Set<(busy: boolean) => void>()

  constructor(
    private readonly controller: Controller,
    private readonly folder: string,
    private readonly baseEnv: Readonly<Record<string, string>> = {},
  ) {}

  /** The project folder this writer works in. */
  get directory(): string {
    return this.folder
  }

  get busy(): boolean {
    return this.pending > 0
  }

  /** Told when the queue becomes busy or idle, so the window can block conflicting actions. */
  onBusyChange(listener: (busy: boolean) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private change(delta: number): void {
    const before = this.busy
    this.pending += delta
    if (before !== this.busy) for (const listener of this.listeners) listener(this.busy)
  }

  /** Runs `job` after everything queued before it, whether that succeeded or not. */
  enqueue<T>(job: () => Promise<T>): Promise<T> {
    this.change(1)
    const result = this.tail.then(job, job)
    this.tail = result.catch(() => undefined).finally(() => this.change(-1))
    return result
  }

  /** Runs one Git command in the queue; resolves with its output or throws a `GitCommandError`. */
  exec(args: readonly string[], options: ExecOptions = {}): Promise<RunResult> {
    return this.enqueue(() => this.execNow(args, options))
  }

  private async execNow(args: readonly string[], options: ExecOptions): Promise<RunResult> {
    const git = await this.controller.which('git')
    if (!git) throw new GitCommandError('unknown', 'Git is not installed.', null)
    const env = { ...this.baseEnv, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
    let carry = ''
    const onStderr = options.onProgress
      ? (chunk: string) => {
          // Git rewrites progress lines with \r.
          const parts = (carry + chunk).split(/[\r\n]/)
          carry = parts.pop() ?? ''
          for (const part of parts) {
            const progress = parseProgress(part)
            if (progress) options.onProgress?.(progress)
          }
        }
      : undefined
    const result = await this.controller.run(git, ['-C', this.folder, ...args], {
      env,
      timeoutMs: options.timeoutMs ?? 120_000,
      maxCapturedBytes: 4 * 1024 * 1024,
      ...(options.stdin !== undefined ? { stdin: options.stdin } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(onStderr ? { onStderr } : {}),
    })
    if (result.exitCode === 0) return result
    let code = result.aborted ? 'unknown' : classifyGitError(`${result.stderr}\n${result.stdout}`)
    // A commit that a hook refused prints only what the hook printed, nothing Git-specific.
    if (
      code === 'unknown' &&
      !result.aborted &&
      subcommand(args) === 'commit' &&
      !/nothing (added )?to commit|no changes added/i.test(`${result.stdout}\n${result.stderr}`)
    ) {
      code = 'hook'
    }
    const text = redactCredentials(result.stderr.trim() || result.stdout.trim())
    throw new GitCommandError(
      code,
      result.aborted ? 'Cancelled.' : text || `git ${args[0] ?? ''} failed`,
      result.exitCode,
    )
  }

  /** The identity Git would use for a commit here (local, global or system configuration). */
  async identity(): Promise<GitIdentity> {
    const read = async (key: string) => {
      try {
        return (await this.execNow(['config', '--get', key], {})).stdout.trim() || undefined
      } catch {
        return undefined
      }
    }
    const [name, email] = await this.enqueue(() =>
      Promise.all([read('user.name'), read('user.email')]),
    )
    return { ...(name ? { name } : {}), ...(email ? { email } : {}) }
  }

  /** Writes the identity, for all repositories (`global`) or only this one (`local`). */
  async setIdentity(identity: Required<GitIdentity>, scope: GitIdentityScope): Promise<void> {
    for (const value of [identity.name, identity.email]) {
      if (
        value.trim() === '' ||
        value.length > 200 ||
        /[\0\r\n]/.test(value) ||
        value.startsWith('-')
      ) {
        throw new GitWriteInputError('Name and e-mail must be one line of normal text.')
      }
    }
    if (!/^[^@\s]+@[^@\s]+$/.test(identity.email)) {
      throw new GitWriteInputError('The e-mail address is not valid.')
    }
    const flag = scope === 'global' ? '--global' : '--local'
    await this.enqueue(async () => {
      await this.execNow(['config', flag, 'user.name', identity.name.trim()], {})
      await this.execNow(['config', flag, 'user.email', identity.email.trim()], {})
    })
  }
}

const writers = new Map<string, { controller: Controller; writer: GitWriter }>()

/** The one writer (and so the one queue) of a project folder, for the controller in use. */
export function writerFor(
  folder: string,
  controller: Controller,
  baseEnv: Readonly<Record<string, string>> = {},
): GitWriter {
  const known = writers.get(folder)
  if (known && known.controller === controller) return known.writer
  const writer = new GitWriter(controller, folder, baseEnv)
  writers.set(folder, { controller, writer })
  return writer
}
