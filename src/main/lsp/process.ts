import { spawn } from 'node:child_process'
import type { Transport } from './client'

/** A running language server process, as far as the host needs to know. */
export interface ServerProcess {
  transport: Transport
  /** Output on stderr, for the log. */
  onStderr: (listener: (text: string) => void) => void
  /** Stops the process and everything it started (ansible-lint, ansible-doc). */
  kill: (signal: 'SIGTERM' | 'SIGKILL') => void
  pid: number | undefined
}

export type ServerSpawner = (options: { cwd: string }) => ServerProcess

/**
 * Starts a Node program that speaks LSP on stdin/stdout. The app's own executable runs it as
 * Node (ELECTRON_RUN_AS_NODE), so no separate Node installation is needed. The process is the
 * leader of its own process group: stopping the group also ends the tools the server started.
 */
export function nodeServerSpawner(
  entry: string,
  options: { env: Readonly<Record<string, string>>; args?: string[]; executable?: string },
): ServerSpawner {
  return ({ cwd }) => {
    const child = spawn(
      options.executable ?? process.execPath,
      [entry, ...(options.args ?? ['--stdio'])],
      {
        cwd,
        env: { ...options.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      },
    )

    // A server that dies makes writes to its stdin fail with EPIPE; the close handler reports it.
    child.stdin.on('error', () => undefined)

    let closed = false
    const closeListeners: ((reason: string) => void)[] = []
    const close = (reason: string) => {
      if (closed) return
      closed = true
      for (const listener of closeListeners) listener(reason)
    }
    child.once('error', (error) => close(`could not start: ${error.message}`))
    child.once('close', (code, signal) => {
      // Whatever the server left behind in its group must not linger.
      if (child.pid !== undefined && process.platform !== 'win32') {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // already gone
        }
      }
      close(signal ? `ended by ${signal}` : `exit code ${code ?? 'none'}`)
    })

    return {
      pid: child.pid,
      transport: {
        write: (data) => void child.stdin.write(data),
        onData: (listener) => child.stdout.on('data', listener),
        onClose: (listener) => closeListeners.push(listener),
      },
      onStderr: (listener) =>
        child.stderr.on('data', (chunk: Buffer) => listener(chunk.toString('utf8'))),
      kill: (signal) => {
        if (child.pid === undefined) return
        try {
          if (process.platform === 'win32') child.kill(signal)
          else process.kill(-child.pid, signal)
        } catch {
          // already gone
        }
      },
    }
  }
}
