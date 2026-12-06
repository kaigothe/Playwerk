import { randomUUID } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import type { ClientChannel } from 'ssh2'
import {
  SHELL_COMMAND,
  type ConnectionResult,
  type ConnectionSummary,
  type TerminalEvent,
  type TerminalErrorCode,
  type TerminalPrompt,
} from '@shared/terminal'
import type { LiveHostResult } from '@shared/live'
import type { Recorder, RecordingService } from './recording'
import { SshError, SshPool, defaultDeps, type SshDeps } from './client'
import { mergeConnection, type InventoryConnectionVars, type SshConnection } from './connection'

export interface TerminalDeps {
  /** How to reach a host, from the inventory (the live service). */
  connectionVars: (
    host: string,
    source?: string,
  ) => Promise<
    { status: 'ok'; vars: Record<string, unknown> } | Exclude<LiveHostResult, { status: 'ok' }>
  >
  /** Where recordings go; without it nothing can be recorded. */
  recordings?: Pick<RecordingService, 'start'>
  /** Overrides for tests. */
  ssh?: Partial<SshDeps>
}

interface Open {
  channel: ClientChannel
  host: string
  size: { cols: number; rows: number }
  recorder?: Recorder | undefined
}

export const summarize = (conn: SshConnection): ConnectionSummary => ({
  name: conn.name,
  host: conn.host,
  port: conn.port,
  user: conn.user,
  identityFiles: conn.identityFiles,
  proxyJump: conn.proxyJump.map(
    (hop) => `${hop.user ? `${hop.user}@` : ''}${hop.host}${hop.port ? `:${hop.port}` : ''}`,
  ),
  hasPassword: conn.password !== undefined,
  origin: conn.origin,
  unsupported: conn.unsupported,
})

/**
 * Terminals on servers: one shared connection per host (the pool), one shell channel per
 * terminal. Questions the connection has for the user (an unknown host key, a passphrase) go to
 * the window as `prompt` events and are answered with `answer`.
 */
export class TerminalService {
  private readonly pool: SshPool
  private readonly deps: SshDeps
  private readonly terminals = new Map<string, Open>()
  private readonly prompts = new Map<
    string,
    (answer: { accept?: boolean; text?: string; remember?: boolean }) => void
  >()

  constructor(private readonly options: TerminalDeps) {
    const refuse = async () => false
    this.deps = defaultDeps({
      confirmHostKey: refuse,
      askPassphrase: async () => undefined,
      ...options.ssh,
    })
    this.pool = new SshPool(this.deps)
  }

  private async resolveConnection(
    host: string,
    source?: string,
  ): Promise<{ conn: SshConnection } | { error: { code: TerminalErrorCode; message: string } }> {
    const result = await this.options.connectionVars(host, source)
    if (result.status === 'no-inventory')
      return { error: { code: 'no-inventory', message: 'No inventory.' } }
    if (result.status === 'no-ansible')
      return { error: { code: 'no-ansible', message: 'Ansible was not found.' } }
    if (result.status === 'vault-locked')
      return { error: { code: 'vault-locked', message: 'The vault is locked.' } }
    if (result.status === 'failed')
      return { error: { code: 'inventory-failed', message: result.message } }
    const config = await this.deps.readSshConfig()
    return {
      conn: mergeConnection(
        host,
        result.vars as InventoryConnectionVars,
        config,
        this.deps.defaultUser,
      ),
    }
  }

  /** The merged connection data of a host, without secrets, for the host detail. */
  async connection(host: string, source?: string): Promise<ConnectionResult> {
    const resolved = await this.resolveConnection(host, source)
    if ('error' in resolved) {
      const { code, message } = resolved.error
      if (code === 'no-inventory' || code === 'no-ansible' || code === 'vault-locked')
        return { status: code }
      return { status: 'failed', message }
    }
    return { status: 'ok', connection: summarize(resolved.conn) }
  }

  /** Answers a question of a connection. Unknown or old ids are ignored. */
  answer(promptId: string, answer: { accept?: boolean; text?: string; remember?: boolean }): void {
    this.prompts.get(promptId)?.(answer)
  }

  /**
   * Opens a terminal and sends its output to `emit` until the shell ends or `signal` aborts.
   * Returns when the terminal is over.
   */
  async open(
    host: string,
    source: string | undefined,
    size: { cols: number; rows: number },
    emit: (event: TerminalEvent) => void,
    signal: AbortSignal,
    record = false,
  ): Promise<void> {
    const pending = new Set<string>()
    const ask = <T>(
      prompt: TerminalPrompt,
      pick: (a: { accept?: boolean; text?: string; remember?: boolean }) => T,
      none: T,
    ) =>
      new Promise<T>((resolve) => {
        const promptId = randomUUID()
        pending.add(promptId)
        const finish = (value: T) => {
          pending.delete(promptId)
          this.prompts.delete(promptId)
          signal.removeEventListener('abort', onAbort)
          resolve(value)
        }
        const onAbort = () => finish(none)
        signal.addEventListener('abort', onAbort)
        this.prompts.set(promptId, (answer) => finish(pick(answer)))
        emit({ type: 'prompt', promptId, prompt })
      })

    try {
      const resolved = await this.resolveConnection(host, source)
      if ('error' in resolved) return emit({ type: 'error', ...resolved.error })
      const { conn } = resolved
      if (signal.aborted) return

      const session = await this.pool.acquire(conn, {
        confirmHostKey: (info) =>
          ask(
            {
              kind: 'host-key',
              host: info.host,
              port: info.port,
              keyType: info.type,
              fingerprint: info.fingerprint,
            },
            (a) => a.accept === true,
            false,
          ),
        askPassphrase: (keyFile, retry) =>
          ask(
            {
              kind: 'passphrase',
              keyFile,
              retry,
              canRemember: this.deps.passphrases?.available() === true,
            },
            (a) =>
              a.text === undefined
                ? undefined
                : { passphrase: a.text, remember: a.remember === true },
            undefined,
          ),
      })
      if (signal.aborted) return
      const channel = await session.terminal({ ...size, command: SHELL_COMMAND })
      const id = randomUUID()
      const entry: Open = { channel, host, size: { ...size } }
      if (record) entry.recorder = await this.options.recordings?.start(host, size)
      this.terminals.set(id, entry)
      const decoder = new StringDecoder('utf8')
      const finished = new Promise<void>((resolve) => {
        channel.on('data', (chunk: Buffer) => {
          const data = decoder.write(chunk)
          if (data) {
            entry.recorder?.output(data)
            emit({ type: 'data', data })
          }
        })
        channel.stderr.on('data', (chunk: Buffer) => {
          const data = decoder.write(chunk)
          entry.recorder?.output(data)
          emit({ type: 'data', data })
        })
        channel.once('close', resolve)
        signal.addEventListener('abort', () => channel.close(), { once: true })
        session.onClose(resolve)
      })
      emit({
        type: 'ready',
        id,
        connection: summarize(conn),
        recording: entry.recorder !== undefined,
      })
      await finished
      this.terminals.delete(id)
      await entry.recorder?.stop()
      if (!signal.aborted) emit({ type: 'closed' })
    } catch (error) {
      if (signal.aborted) return
      const code: TerminalErrorCode = error instanceof SshError ? error.code : 'failed'
      emit({ type: 'error', code, message: error instanceof Error ? error.message : String(error) })
    } finally {
      for (const promptId of pending) this.prompts.delete(promptId)
    }
  }

  /**
   * Runs one command on a server over the shared connection (no terminal). A question of the
   * connection (a host key never seen, a passphrase) cannot be answered here: the server must have
   * been opened in a terminal once, which asks.
   */
  async exec(
    host: string,
    source: string | undefined,
    command: string,
  ): Promise<
    { status: 'ok'; stdout: string } | { status: 'error'; code: TerminalErrorCode; message: string }
  > {
    const resolved = await this.resolveConnection(host, source)
    if ('error' in resolved) return { status: 'error', ...resolved.error }
    try {
      const session = await this.pool.acquire(resolved.conn, {
        confirmHostKey: async () => false,
        askPassphrase: async () => undefined,
      })
      const result = await session.exec(command)
      return { status: 'ok', stdout: result.stdout }
    } catch (error) {
      const code: TerminalErrorCode = error instanceof SshError ? error.code : 'failed'
      const message =
        code === 'host-key-rejected'
          ? 'This server is not known yet. Open a terminal on it once to confirm its key.'
          : error instanceof Error
            ? error.message
            : String(error)
      return { status: 'error', code, message }
    }
  }

  write(id: string, data: string): void {
    this.terminals.get(id)?.channel.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const open = this.terminals.get(id)
    if (!open) return
    open.size = { cols, rows }
    open.channel.setWindow(rows, cols, 0, 0)
    open.recorder?.resize(cols, rows)
  }

  /** Starts or stops the recording of a running terminal; returns whether it is recorded now. */
  async setRecording(id: string, on: boolean): Promise<boolean> {
    const open = this.terminals.get(id)
    if (!open) return false
    if (on && !open.recorder)
      open.recorder = await this.options.recordings?.start(open.host, open.size)
    if (!on && open.recorder) {
      const recorder = open.recorder
      open.recorder = undefined
      await recorder.stop()
    }
    return open.recorder !== undefined
  }

  close(id: string): void {
    this.terminals.get(id)?.channel.close()
  }

  /** Told whenever the set of connected servers changes. */
  onConnectionsChange(listener: (hosts: string[]) => void): () => void {
    return this.pool.onChange(listener)
  }

  connected(): Promise<string[]> {
    return this.pool.connected()
  }

  /** One server (all its terminals end) or, without a name, every connection. */
  async disconnect(host?: string): Promise<void> {
    if (host === undefined) await this.pool.disconnectAll()
    else await this.pool.disconnect(host)
  }
}
