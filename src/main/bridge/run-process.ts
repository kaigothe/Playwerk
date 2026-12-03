import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { SpawnError, type RunOptions, type RunResult } from './controller'

const DEFAULT_MAX_CAPTURED_BYTES = 1024 * 1024
const DEFAULT_KILL_GRACE_MS = 3000

/** Collects text up to a byte limit. */
class Capture {
  private text = ''
  private bytes = 0
  truncated = false

  constructor(private readonly limit: number) {}

  add(chunk: string): void {
    if (this.truncated) return
    const size = Buffer.byteLength(chunk)
    if (this.bytes + size > this.limit) {
      this.truncated = true
      return
    }
    this.text += chunk
    this.bytes += size
  }

  toString(): string {
    return this.text
  }
}

/**
 * Sends a signal to the whole process tree. On POSIX the child is started as leader of its own
 * process group, so a negative pid reaches it and everything it started (ansible forks workers
 * and ssh processes).
 */
function signalTree(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  } catch {
    // The group is already gone.
  }
}

/** Starts a process and resolves when it has ended; see `Controller.run` for the options. */
export function runProcess(
  cmd: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now()

    if (options.signal?.aborted) {
      resolve({
        exitCode: null,
        signal: null,
        stdout: '',
        stderr: '',
        truncated: false,
        timedOut: false,
        aborted: true,
        durationMs: 0,
      })
      return
    }

    const child = spawn(cmd, [...args], {
      cwd: options.cwd,
      env: options.env ? { ...options.env } : undefined,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Own process group, so the whole tree can be stopped. Not available on Windows.
      detached: process.platform !== 'win32',
      shell: false,
      windowsHide: true,
    })

    const limit = options.maxCapturedBytes ?? DEFAULT_MAX_CAPTURED_BYTES
    const capturing = options.capture !== false
    const stdout = new Capture(limit)
    const stderr = new Capture(limit)
    const stdoutDecoder = new StringDecoder('utf8')
    const stderrDecoder = new StringDecoder('utf8')

    let timedOut = false
    let aborted = false
    let settled = false
    let timeoutTimer: NodeJS.Timeout | undefined
    let killTimer: NodeJS.Timeout | undefined

    const stop = () => {
      if (child.pid === undefined || killTimer) return
      if (process.platform === 'win32') {
        child.kill()
        return
      }
      signalTree(child.pid, 'SIGTERM')
      killTimer = setTimeout(
        () => signalTree(child.pid!, 'SIGKILL'),
        options.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
      )
    }

    const onAbort = () => {
      aborted = true
      stop()
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    if (options.timeoutMs !== undefined) {
      timeoutTimer = setTimeout(() => {
        timedOut = true
        stop()
      }, options.timeoutMs)
    }

    const cleanUp = () => {
      clearTimeout(timeoutTimer)
      clearTimeout(killTimer)
      options.signal?.removeEventListener('abort', onAbort)
    }

    child.stdout.on('data', (data: Buffer) => {
      const text = stdoutDecoder.write(data)
      if (text === '') return
      if (capturing) stdout.add(text)
      options.onStdout?.(text)
    })
    child.stderr.on('data', (data: Buffer) => {
      const text = stderrDecoder.write(data)
      if (text === '') return
      if (capturing) stderr.add(text)
      options.onStderr?.(text)
    })

    // A tool that exits without reading stdin makes this write fail with EPIPE; that is fine.
    child.stdin.on('error', () => undefined)
    child.stdin.end(options.stdin)

    child.once('error', (error: NodeJS.ErrnoException) => {
      if (settled) return
      settled = true
      cleanUp()
      reject(new SpawnError(cmd, error))
    })

    // 'close' (not 'exit') so that all output has been read.
    child.once('close', (exitCode, signal) => {
      if (settled) return
      settled = true
      cleanUp()
      // Anything the tool left behind in its group (a worker that outlived it) must not linger.
      if (child.pid !== undefined && process.platform !== 'win32') signalTree(child.pid, 'SIGKILL')

      const restOut = stdoutDecoder.end()
      if (restOut !== '') {
        if (capturing) stdout.add(restOut)
        options.onStdout?.(restOut)
      }
      const restErr = stderrDecoder.end()
      if (restErr !== '') {
        if (capturing) stderr.add(restErr)
        options.onStderr?.(restErr)
      }

      resolve({
        exitCode,
        signal,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
        truncated: stdout.truncated || stderr.truncated,
        timedOut,
        aborted,
        durationMs: Date.now() - startedAt,
      })
    })
  })
}
