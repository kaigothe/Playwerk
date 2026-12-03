import type { Controller, RunOptions, RunResult } from './controller'
import { runProcess } from './run-process'
import { windowsToWsl, WslPathError } from './wsl-paths'

export { WslPathError }

/**
 * Runs everything inside one WSL2 distribution, through `wsl.exe`:
 *
 *     wsl.exe -d <distro> --cd <directory> --exec env NAME=value ... <command> <arguments>
 *
 * `--exec` starts the command without a shell, so arguments arrive as they are given. The
 * environment is passed with `env`, because `wsl.exe` hands only what `WSLENV` names to the
 * distribution. Paths are translated to their Linux form (wsl-paths.ts).
 */
export class WslController implements Controller {
  readonly kind = 'wsl'

  constructor(
    readonly distro: string,
    /** The Linux environment of commands that do not bring their own (PATH of the distribution). */
    private readonly env: Readonly<Record<string, string>> = {},
    /** Where `wsl.exe` is; the name finds it on Windows' PATH. */
    private readonly wslExe = 'wsl.exe',
  ) {}

  private wrap(
    cmd: string,
    args: readonly string[],
    options: RunOptions,
  ): { args: string[]; options: RunOptions } {
    const environment = options.env ?? this.env
    const wslArgs = ['-d', this.distro]
    if (options.cwd !== undefined) wslArgs.push('--cd', windowsToWsl(options.cwd, this.distro))
    wslArgs.push(
      '--exec',
      'env',
      ...Object.entries(environment).map(([name, value]) => `${name}=${value}`),
      cmd,
      ...args,
    )
    // The Windows side starts wsl.exe in the Windows environment; the Linux one travels in the arguments.
    const { cwd: _cwd, env: _env, ...rest } = options
    return { args: wslArgs, options: rest }
  }

  async run(cmd: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    const wrapped = this.wrap(cmd, args, options)
    return runProcess(this.wslExe, wrapped.args, wrapped.options)
  }

  /** Runs a small query in the distribution without a shell and returns its first line. */
  private async query(cmd: string, args: readonly string[]): Promise<string | undefined> {
    const result = await this.run(cmd, args, { timeoutMs: 15_000 })
    if (result.exitCode !== 0) return undefined
    const line = result.stdout.split('\n')[0]?.trim()
    return line === '' ? undefined : line
  }

  async which(tool: string): Promise<string | undefined> {
    if (tool.startsWith('/')) {
      const found = await this.run('test', ['-x', tool], { timeoutMs: 15_000 })
      return found.exitCode === 0 ? tool : undefined
    }
    // `command -v` is a shell built-in: the tool name is handed over as an argument, never spliced into the script.
    const result = await this.run('sh', ['-c', 'command -v -- "$1"', 'sh', tool], {
      timeoutMs: 15_000,
    })
    const line = result.stdout.split('\n')[0]?.trim()
    return result.exitCode === 0 && line ? line : undefined
  }

  toControllerPath(path: string): Promise<string> {
    return Promise.resolve(windowsToWsl(path, this.distro))
  }

  async realPath(path: string): Promise<string> {
    return (await this.query('readlink', ['-f', '--', path])) ?? path
  }
}
