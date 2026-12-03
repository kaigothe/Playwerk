import { access, constants, realpath, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import type { Controller, RunOptions, RunResult } from './controller'
import { runProcess } from './run-process'

/**
 * Runs everything on this computer (macOS, Linux). `env` is the environment handed to every
 * command that does not bring its own; it also decides where `which` looks.
 */
export class LocalController implements Controller {
  readonly kind = 'local'

  constructor(private readonly env: Readonly<Record<string, string>> = envOf(process.env)) {}

  run(cmd: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    return runProcess(cmd, args, { ...options, env: options.env ?? this.env })
  }

  async which(tool: string): Promise<string | undefined> {
    if (isAbsolute(tool)) return (await isExecutable(tool)) ? tool : undefined
    for (const dir of (this.env['PATH'] ?? '').split(delimiter)) {
      if (dir === '') continue
      const candidate = join(dir, tool)
      if (await isExecutable(candidate)) return candidate
    }
    return undefined
  }

  toControllerPath(path: string): Promise<string> {
    return Promise.resolve(path)
  }

  realPath(path: string): Promise<string> {
    return realpath(path).catch(() => path)
  }
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function envOf(source: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(source).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )
}
