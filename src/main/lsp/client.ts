import { createMessageReader, encodeMessage } from './jsonrpc'

/** The two ends of a connection to a language server. */
export interface Transport {
  write: (data: Buffer) => void
  onData: (listener: (chunk: Buffer) => void) => void
  /** The connection ended: the process exited or closed its output. */
  onClose: (listener: (reason: string) => void) => void
}

export type RequestHandler = (params: unknown) => unknown | Promise<unknown>
export type NotificationHandler = (params: unknown) => void

/** A request that the server answered with an error, or did not answer in time. */
export class LspError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message)
    this.name = 'LspError'
  }
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout | undefined
}

interface Incoming {
  id?: number | string
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string }
}

const DEFAULT_TIMEOUT_MS = 30_000

/**
 * The client side of the Language Server Protocol over a transport: requests that are matched to
 * their answers, notifications in both directions, and the requests a server makes of its client
 * (it asks for the settings, for instance). Knows nothing about Ansible or about processes.
 */
export class LspClient {
  private nextId = 1
  private closed = false
  private readonly pending = new Map<number, Pending>()
  private readonly requestHandlers = new Map<string, RequestHandler>()
  private readonly notificationHandlers = new Map<string, NotificationHandler[]>()
  private readonly closeListeners: ((reason: string) => void)[] = []

  constructor(private readonly transport: Transport) {
    const reader = createMessageReader(
      (message) => void this.handle(message as Incoming),
      (reason) => console.warn(`Language server sent something unreadable: ${reason}`),
    )
    transport.onData((chunk) => reader.push(chunk))
    transport.onClose((reason) => this.end(reason))
  }

  /** Answers a request the server makes (`workspace/configuration`, ...). */
  onRequest(method: string, handler: RequestHandler): void {
    this.requestHandlers.set(method, handler)
  }

  onNotification(method: string, handler: NotificationHandler): void {
    this.notificationHandlers.set(method, [
      ...(this.notificationHandlers.get(method) ?? []),
      handler,
    ])
  }

  onClose(listener: (reason: string) => void): void {
    this.closeListeners.push(listener)
  }

  get isClosed(): boolean {
    return this.closed
  }

  /** Sends a request and resolves with the result. Rejects on an error answer, a timeout, or when the connection ends. */
  request<T = unknown>(
    method: string,
    params: unknown,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<T> {
    if (this.closed) return Promise.reject(new LspError('The language server is not running.'))
    const id = this.nextId++

    return new Promise<T>((resolve, reject) => {
      const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new LspError(`${method} timed out after ${timeoutMs} ms`))
      }, timeoutMs)

      const finish =
        <R>(settle: (value: R) => void) =>
        (value: R) => {
          clearTimeout(timer)
          options.signal?.removeEventListener('abort', onAbort)
          settle(value)
        }
      const onAbort = () => {
        if (!this.pending.delete(id)) return
        clearTimeout(timer)
        // Tell the server it need not answer any more (it may ignore this).
        this.send({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id } })
        reject(new LspError(`${method} was cancelled`))
      }
      if (options.signal?.aborted) {
        clearTimeout(timer)
        reject(new LspError(`${method} was cancelled`))
        return
      }
      options.signal?.addEventListener('abort', onAbort, { once: true })

      this.pending.set(id, {
        resolve: finish(resolve as (value: unknown) => void),
        reject: finish(reject),
        timer,
      })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: unknown): void {
    if (!this.closed) this.send({ jsonrpc: '2.0', method, params })
  }

  private send(message: unknown): void {
    try {
      this.transport.write(encodeMessage(message))
    } catch {
      // The process is gone; the close handler reports it.
    }
  }

  private async handle(message: Incoming): Promise<void> {
    if (message.method !== undefined && message.id !== undefined) {
      // A request from the server: it waits for our answer.
      const handler = this.requestHandlers.get(message.method)
      try {
        const result = handler ? await handler(message.params) : null
        this.send({ jsonrpc: '2.0', id: message.id, result: result ?? null })
      } catch (error) {
        this.send({
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32603, message: error instanceof Error ? error.message : 'error' },
        })
      }
    } else if (message.method !== undefined) {
      for (const handler of this.notificationHandlers.get(message.method) ?? []) {
        try {
          handler(message.params)
        } catch (error) {
          console.error(`Handler of ${message.method} failed`, error)
        }
      }
    } else if (typeof message.id === 'number') {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new LspError(message.error.message, message.error.code))
      else pending.resolve(message.result)
    }
  }

  private end(reason: string): void {
    if (this.closed) return
    this.closed = true
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(new LspError(`The language server stopped: ${reason}`))
    }
    this.pending.clear()
    for (const listener of this.closeListeners) listener(reason)
  }

  /** Ends the connection from our side; pending requests fail. */
  dispose(): void {
    this.end('closed')
  }
}
