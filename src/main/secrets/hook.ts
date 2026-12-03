import { execFile } from 'node:child_process'
import { chmod, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { HookActionResult, HookStatus } from '@shared/check'

const run = promisify(execFile)

/** What marks the hook as ours: only a file with this is ever replaced or removed by Playwerk. */
export const HOOK_MARKER = 'playwerk-secret-scan'

const quote = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`

/** The program that runs the scanner: a small script that starts the app's binary as Node. */
export function launcherScript(execPath: string, cliPath: string): string {
  return `#!/bin/sh
# Runs the Playwerk command line ("playwerk scan ..."). Written by Playwerk; it is rewritten when the app starts.
ELECTRON_RUN_AS_NODE=1 exec ${quote(execPath)} ${quote(cliPath)} "$@"
`
}

export function hookScript(launcher: string): string {
  return `#!/bin/sh
# ${HOOK_MARKER}: installed by Playwerk (Secrets, Git hook). Delete this file to uninstall it.
LAUNCHER=${quote(launcher)}
if [ ! -x "$LAUNCHER" ]; then
  echo "playwerk: the scanner was not found at $LAUNCHER; the secret scan is skipped." >&2
  exit 0
fi
exec "$LAUNCHER" scan --staged
`
}

async function git(cwd: string, args: string[]): Promise<string | undefined> {
  try {
    return (await run('git', args, { cwd })).stdout.trim()
  } catch {
    return undefined
  }
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  )
}

export interface HookDeps {
  getRoot: () => Promise<string | undefined>
  /** Writes the launcher script and returns its path. */
  ensureLauncher: () => Promise<string>
  platform?: NodeJS.Platform
}

export class HookService {
  constructor(private readonly deps: HookDeps) {}

  private async hookFile(root: string): Promise<string | undefined> {
    const folder = await git(root, ['rev-parse', '--git-path', 'hooks'])
    if (!folder) return undefined
    return join(isAbsolute(folder) ? folder : join(root, folder), 'pre-commit')
  }

  private async snippetFor(
    root: string,
    launcher: string,
  ): Promise<HookStatus & { status: 'other' }> {
    const command = `${quote(launcher)} scan --staged`
    if (await exists(join(root, '.pre-commit-config.yaml'))) {
      return {
        status: 'other',
        framework: 'pre-commit',
        snippet: `# in .pre-commit-config.yaml, under repos:\n  - repo: local\n    hooks:\n      - id: playwerk-secret-scan\n        name: Playwerk secret scan\n        entry: ${command}\n        language: system\n        pass_filenames: false`,
      }
    }
    const hooksPath = await git(root, ['config', '--get', 'core.hooksPath'])
    if (hooksPath && /\.husky/.test(hooksPath)) {
      return {
        status: 'other',
        framework: 'husky',
        snippet: `# add this line to .husky/pre-commit\n${command}`,
      }
    }
    return {
      status: 'other',
      framework: 'unknown',
      snippet: `# add this line to your pre-commit hook\n${command}`,
    }
  }

  async status(): Promise<HookStatus> {
    if ((this.deps.platform ?? process.platform) === 'win32') return { status: 'unsupported' }
    const root = await this.deps.getRoot()
    if (!root) return { status: 'not-git' }
    const file = await this.hookFile(root)
    if (!file) return { status: 'not-git' }
    if (!(await exists(file))) return { status: 'none' }
    const text = await readFile(file, 'utf8').catch(() => '')
    if (text.includes(HOOK_MARKER)) return { status: 'installed' }
    return this.snippetFor(root, await this.deps.ensureLauncher())
  }

  /** Installs the hook when there is none; another hook is never touched. */
  async install(): Promise<HookActionResult> {
    const current = await this.status()
    if (
      current.status === 'unsupported' ||
      current.status === 'not-git' ||
      current.status === 'other'
    )
      return current
    const root = (await this.deps.getRoot())!
    const file = (await this.hookFile(root))!
    try {
      const launcher = await this.deps.ensureLauncher()
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, hookScript(launcher), { mode: 0o755 })
      await chmod(file, 0o755)
      return { status: 'ok' }
    } catch (error) {
      return { status: 'failed', message: (error as Error).message }
    }
  }

  /** Removes the hook, if it is ours. */
  async remove(): Promise<HookActionResult> {
    const current = await this.status()
    if (current.status !== 'installed')
      return current.status === 'none' ? { status: 'ok' } : current
    const root = (await this.deps.getRoot())!
    try {
      await unlink((await this.hookFile(root))!)
      return { status: 'ok' }
    } catch (error) {
      return { status: 'failed', message: (error as Error).message }
    }
  }
}
