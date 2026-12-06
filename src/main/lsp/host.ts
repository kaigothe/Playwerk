import { LspClient, LspError } from './client'
import type { ServerProcess, ServerSpawner } from './process'
import { log } from '../log'

export type HostState = 'stopped' | 'starting' | 'ready' | 'restarting' | 'failed'

export interface HostStatus {
  state: HostState
  /** Why it is failed or restarting: the last exit or error. */
  reason?: string
}

export interface PublishedDiagnostics {
  uri: string
  diagnostics: unknown[]
}

interface OpenDocument {
  languageId: string
  version: number
  text: string
}

export interface HostOptions {
  spawn: ServerSpawner
  /** The settings the server asks for with `workspace/configuration`; one answer per item. */
  settings: () => unknown
  /** How often a crashed server is started again before it counts as failed. Default 3. */
  maxRestarts?: number
  /** The restarts are counted within this time. Default 60 s. */
  restartWindowMs?: number
  /** Wait before a restart. Default 500 ms. */
  restartDelayMs?: number
  initializeTimeoutMs?: number
  requestTimeoutMs?: number
}

/**
 * Runs one language server for one project: starts it, tells it about the open documents, starts
 * it again when it crashes (a few times, then it counts as failed), and stops it. The documents
 * are kept here, so a server that was restarted gets them again without the window noticing.
 */
export class LanguageServerHost {
  private state: HostState = 'stopped'
  private reason: string | undefined
  private client: LspClient | undefined
  private process: ServerProcess | undefined
  private root: string | undefined
  private stopping = false
  private restartTimes: number[] = []
  private restartTimer: NodeJS.Timeout | undefined
  /** Starts of the server; a callback of an older one must not touch the current one. */
  private generation = 0
  private readonly documents = new Map<string, OpenDocument>()
  private readonly statusListeners: ((status: HostStatus) => void)[] = []
  private readonly diagnosticsListeners: ((published: PublishedDiagnostics) => void)[] = []

  constructor(private readonly options: HostOptions) {}

  get status(): HostStatus {
    return { state: this.state, ...(this.reason !== undefined && { reason: this.reason }) }
  }

  get pid(): number | undefined {
    return this.process?.pid
  }

  onStatus(listener: (status: HostStatus) => void): void {
    this.statusListeners.push(listener)
  }

  onDiagnostics(listener: (published: PublishedDiagnostics) => void): void {
    this.diagnosticsListeners.push(listener)
  }

  private setState(state: HostState, reason?: string): void {
    this.state = state
    this.reason = reason
    for (const listener of this.statusListeners) listener(this.status)
  }

  /** Starts the server for a project folder. Resolves when it is ready, or has failed. */
  async start(root: string): Promise<void> {
    if (this.state !== 'stopped' && this.state !== 'failed') await this.stop()
    this.root = root
    this.stopping = false
    this.restartTimes = []
    await this.launch('starting')
  }

  private async launch(state: 'starting' | 'restarting'): Promise<void> {
    const root = this.root
    if (root === undefined) return
    const generation = ++this.generation
    // A restart already said so when the server went down; say it only once.
    if (this.state !== state) this.setState(state, state === 'restarting' ? this.reason : undefined)

    const server = this.options.spawn({ cwd: root })
    const client = new LspClient(server.transport)
    this.process = server
    this.client = client

    server.onStderr((text) => log.info(`[language server] ${text.trimEnd()}`))
    client.onRequest('workspace/configuration', (params) => {
      const items = (params as { items?: unknown[] } | undefined)?.items ?? []
      return items.map(() => this.options.settings())
    })
    client.onRequest('workspace/workspaceFolders', () => [
      { uri: pathToUri(root), name: 'project' },
    ])
    client.onNotification('textDocument/publishDiagnostics', (params) => {
      for (const listener of this.diagnosticsListeners) listener(params as PublishedDiagnostics)
    })
    client.onNotification('window/logMessage', (params) => {
      const { message } = (params ?? {}) as { message?: string }
      if (message) log.info(`[language server] ${message}`)
    })
    client.onClose((reason) => {
      if (generation === this.generation) this.handleExit(reason)
    })

    try {
      await client.request(
        'initialize',
        {
          processId: process.pid,
          clientInfo: { name: 'Playwerk' },
          rootUri: pathToUri(root),
          workspaceFolders: [{ uri: pathToUri(root), name: 'project' }],
          capabilities: {
            workspace: { configuration: true, workspaceFolders: true },
            textDocument: {
              synchronization: { didSave: false },
              hover: { contentFormat: ['markdown', 'plaintext'] },
              completion: {
                completionItem: {
                  snippetSupport: true,
                  documentationFormat: ['markdown', 'plaintext'],
                },
              },
              definition: { linkSupport: false },
              publishDiagnostics: {},
            },
          },
        },
        { timeoutMs: this.options.initializeTimeoutMs ?? 60_000 },
      )
    } catch (error) {
      // The close handler deals with a server that exited; here it did not answer at all.
      if (generation === this.generation && !client.isClosed) {
        this.killCurrent()
        // Its exit, which follows from the kill, is not a second crash: the next start's
        // generation makes the close handler ignore it.
        this.generation++
        this.handleExit(error instanceof Error ? error.message : 'initialize failed')
      }
      return
    }
    if (generation !== this.generation || this.stopping) return

    client.notify('initialized', {})
    this.setState('ready')
    // A restarted server knows nothing yet: give it back what is open.
    for (const [uri, document] of this.documents) this.sendOpen(client, uri, document)
  }

  private killCurrent(): void {
    this.process?.kill('SIGKILL')
  }

  private handleExit(reason: string): void {
    this.client = undefined
    this.process = undefined
    if (this.stopping) {
      this.setState('stopped')
      return
    }

    const window = this.options.restartWindowMs ?? 60_000
    const now = Date.now()
    this.restartTimes = [...this.restartTimes.filter((time) => now - time < window), now]
    if (this.restartTimes.length > (this.options.maxRestarts ?? 3)) {
      log.warn(`Language server failed repeatedly: ${reason}`)
      this.setState('failed', reason)
      return
    }

    log.warn(`Language server stopped (${reason}); starting it again`)
    this.setState('restarting', reason)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined
      if (!this.stopping) void this.launch('restarting')
    }, this.options.restartDelayMs ?? 500)
  }

  /** Stops the server: asks politely, then ends the process and what it started. */
  async stop(): Promise<void> {
    this.stopping = true
    clearTimeout(this.restartTimer)
    this.restartTimer = undefined
    this.generation++
    const { client, process: server } = this
    this.client = undefined
    this.process = undefined
    this.documents.clear()

    if (client && !client.isClosed) {
      try {
        await client.request('shutdown', null, { timeoutMs: 2000 })
        client.notify('exit', null)
      } catch {
        // It did not answer; the kill below ends it.
      }
      client.dispose()
    }
    if (server) {
      server.kill('SIGTERM')
      setTimeout(() => server.kill('SIGKILL'), 1500).unref()
    }
    this.setState('stopped')
  }

  /* ---------- documents ---------- */

  private sendOpen(client: LspClient, uri: string, document: OpenDocument): void {
    client.notify('textDocument/didOpen', {
      textDocument: {
        uri,
        languageId: document.languageId,
        version: document.version,
        text: document.text,
      },
    })
  }

  openDocument(uri: string, languageId: string, version: number, text: string): void {
    const document = { languageId, version, text }
    this.documents.set(uri, document)
    if (this.state === 'ready' && this.client) this.sendOpen(this.client, uri, document)
  }

  changeDocument(uri: string, version: number, text: string): void {
    const document = this.documents.get(uri)
    if (!document) return
    document.version = version
    document.text = text
    if (this.state === 'ready') {
      this.client?.notify('textDocument/didChange', {
        textDocument: { uri, version },
        // The whole text: simple, and a playbook is small next to what a server handles.
        contentChanges: [{ text }],
      })
    }
  }

  /** The file was written: the server runs ansible-lint on the saved file now (it does so on open and save only). */
  saveDocument(uri: string): void {
    if (this.state === 'ready' && this.documents.has(uri))
      this.client?.notify('textDocument/didSave', { textDocument: { uri } })
  }

  closeDocument(uri: string): void {
    if (!this.documents.delete(uri)) return
    if (this.state === 'ready')
      this.client?.notify('textDocument/didClose', { textDocument: { uri } })
  }

  /* ---------- requests ---------- */

  /** A request to the server; rejects at once when it is not running, so the window is not kept waiting. */
  request<T>(method: string, params: unknown, signal?: AbortSignal): Promise<T> {
    if (this.state !== 'ready' || !this.client) {
      return Promise.reject(new LspError('The language server is not ready.'))
    }
    return this.client.request<T>(method, params, {
      timeoutMs: this.options.requestTimeoutMs ?? 15_000,
      ...(signal && { signal }),
    })
  }
}

/** `file:///…` for an absolute path. */
export function pathToUri(path: string): string {
  return new URL(`file://${path.split('/').map(encodeURIComponent).join('/')}`).href
}

/** The path of a `file://` URI, or undefined for another scheme. */
export function uriToPath(uri: string): string | undefined {
  try {
    const url = new URL(uri)
    return url.protocol === 'file:' ? decodeURIComponent(url.pathname) : undefined
  } catch {
    return undefined
  }
}
