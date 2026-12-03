import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

export const execFileAsync = promisify(execFile)

export const repoRoot = resolve(import.meta.dirname, '../..')
export const fixtureProject = resolve(repoRoot, 'test/fixtures/projekt-basis')
export const fixtureVaultPassFile = resolve(fixtureProject, '.vault-pass-test')

/**
 * True when the command can be found on PATH. Integration tests skip locally when a tool is
 * missing, but never in CI: there a missing tool must fail the run instead of hiding tests.
 */
export async function hasCommand(command: string): Promise<boolean> {
  try {
    await execFileAsync(command, ['--version'])
    return true
  } catch {
    return false
  }
}

export const isCI = Boolean(process.env['CI'])
