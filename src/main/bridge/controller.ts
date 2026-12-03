/**
 * The machine that runs Ansible. On macOS and Linux that is this computer (LocalController);
 * on Windows it will be a WSL2 distribution (WslController, M1-15). Everything that starts a
 * command-line tool goes through this interface, so the rest of the app never needs to know
 * where the tool really runs.
 */
export interface Controller {
  readonly kind: 'local' | 'wsl'

  /** Starts `cmd` (no shell, arguments as array) and resolves when it has ended. */
  run(cmd: string, args: readonly string[], options?: RunOptions): Promise<RunResult>

  /** Absolute path of an executable on the controller's PATH, or undefined. */
  which(tool: string): Promise<string | undefined>

  /**
   * Converts a path of this computer into the path the controller sees. The identity for the
   * local controller; `wslpath` for WSL2.
   */
  toControllerPath(path: string): Promise<string>

  /** The path with symbolic links resolved (`/opt/homebrew/bin/x` → `/opt/homebrew/Cellar/…`). */
  realPath(path: string): Promise<string>
}

export interface RunOptions {
  /** Working directory, in the controller's path notation. */
  cwd?: string
  /** Environment variables; replaces the controller's default environment. */
  env?: Readonly<Record<string, string>>
  /** Written to stdin, which is then closed. Without it stdin is closed at once. */
  stdin?: string
  /** The process tree is stopped after this many milliseconds. */
  timeoutMs?: number
  /** Aborting stops the process tree. */
  signal?: AbortSignal
  /** Called with each piece of output as it arrives (decoded UTF-8, not split at lines). */
  onStdout?: (chunk: string) => void
  onStderr?: (chunk: string) => void
  /**
   * Keep output in the result? Default true, capped at `maxCapturedBytes` per stream.
   * Turn off for long runs that are consumed through the callbacks.
   */
  capture?: boolean
  maxCapturedBytes?: number
  /** Time between the polite stop (SIGTERM) and the hard one (SIGKILL). Default 3000. */
  killGraceMs?: number
}

export interface RunResult {
  /** Null when the process was ended by a signal. */
  exitCode: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  /** Output was cut at `maxCapturedBytes`. */
  truncated: boolean
  timedOut: boolean
  aborted: boolean
  durationMs: number
}

/** The command could not be started at all (not found, not executable, bad working directory). */
export class SpawnError extends Error {
  readonly code: 'not-found' | 'not-executable' | 'spawn-failed'

  constructor(
    readonly command: string,
    cause: NodeJS.ErrnoException,
  ) {
    super(`Could not start ${command}: ${cause.message}`, { cause })
    this.name = 'SpawnError'
    this.code =
      cause.code === 'ENOENT'
        ? 'not-found'
        : cause.code === 'EACCES'
          ? 'not-executable'
          : 'spawn-failed'
  }
}
