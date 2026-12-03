import type { GitStatus } from '@shared/workspace'
import type { Controller } from '../bridge/controller'
import { parseGitStatus } from './parse'

const notARepo: GitStatus = { isRepo: false, files: {}, dirtyDirs: [] }

/**
 * Git's own view of the project folder, through the same controller as every other tool. A
 * folder that is not in a repository, or a machine without Git, is a normal case and gives
 * `isRepo: false`, never an error: the explorer then simply shows no Git information.
 */
export async function readGitStatus(controller: Controller, folder: string): Promise<GitStatus> {
  const git = await controller.which('git')
  if (!git) return notARepo

  // --no-optional-locks: reading the status must not make a `git commit` of the user fail.
  const base = ['--no-optional-locks', '-C', folder]
  try {
    const prefix = await controller.run(git, [...base, 'rev-parse', '--show-prefix'], {
      timeoutMs: 15_000,
      maxCapturedBytes: 64 * 1024,
    })
    if (prefix.exitCode !== 0) return notARepo

    const status = await controller.run(
      git,
      [...base, 'status', '--porcelain=v2', '-z', '--branch', '--ignored', '--', '.'],
      { timeoutMs: 30_000, maxCapturedBytes: 16 * 1024 * 1024 },
    )
    if (status.exitCode !== 0) return notARepo
    return parseGitStatus(status.stdout, prefix.stdout.trim())
  } catch {
    return notARepo
  }
}
