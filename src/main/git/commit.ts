import type { Controller } from '../bridge/controller'

export interface GitCommitInfo {
  commit: string
  /** Files were changed and not committed. */
  dirty: boolean
}

/** The commit the project is at, or undefined outside a repository, without Git, or in a repository without a commit. */
export async function readGitCommit(
  controller: Controller,
  folder: string,
): Promise<GitCommitInfo | undefined> {
  try {
    const git = await controller.which('git')
    if (!git) return undefined
    const base = ['--no-optional-locks', '-C', folder]
    const head = await controller.run(git, [...base, 'rev-parse', 'HEAD'], {
      timeoutMs: 15_000,
      maxCapturedBytes: 4096,
    })
    const commit = head.stdout.trim()
    if (head.exitCode !== 0 || !/^[0-9a-f]{7,64}$/.test(commit)) return undefined
    const status = await controller.run(git, [...base, 'status', '--porcelain', '--', '.'], {
      timeoutMs: 30_000,
      maxCapturedBytes: 1024 * 1024,
    })
    return { commit, dirty: status.exitCode === 0 && status.stdout.trim() !== '' }
  } catch {
    return undefined
  }
}
