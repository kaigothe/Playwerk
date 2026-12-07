import type { ModelStore } from './store'
import type { NewRequest, WorkerReply, WorkerRequest } from './protocol'

/*
 * Runs the model in a process of its own, on demand. The process starts with the first request,
 * ends after a time without requests (its memory goes back to the system), and starts again when
 * it crashed or was ended: the app never depends on it. There is one process and one model, so
 * two models are never in memory at once.
 */

export interface WorkerHandle {
  pid: number | undefined
  post(message: WorkerRequest): void
  onMessage(listener: (reply: WorkerReply) => void): void
  onExit(listener: () => void): void
  kill(): void
}

export interface AiDeps {
  store: ModelStore
  spawn: () => WorkerHandle
  /** The process ends after this long without a request. */
  idleMs?: number
  /** A request that is not answered in this time ends the process. */
  requestTimeoutMs?: number
}

export const AI_IDLE_MS = 5 * 60_000
export const AI_REQUEST_TIMEOUT_MS = 120_000

export type AiStatus = { worker: 'stopped' | 'starting' | 'ready'; pid?: number }

export type EmbedResult =
  | { status: 'ok'; vectors: Float32Array[] }
  /** The model is not (completely) downloaded. */
  | { status: 'no-model' }
  | { status: 'failed'; message: string }

export type SelfTestResult =
  | { status: 'ok'; dimension: number; ms: number; pid: number | undefined }
  | { status: 'no-model' }
  | { status: 'failed'; message: string }

/** The process ended while a request was open. */
class CrashError extends Error {
  constructor() {
    super('The AI process ended unexpectedly.')
    this.name = 'CrashError'
  }
}

interface Pending {
  resolve: (reply: WorkerReply & { ok: true }) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class AiService {
  private worker: WorkerHandle | undefined
  private starting: Promise<WorkerHandle> | undefined
  private readonly pending = new Map<number, Pending>()
  private counter = 0
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private state: AiStatus['worker'] = 'stopped'
  private readonly listeners = new Set<(status: AiStatus) => void>()

  constructor(private readonly deps: AiDeps) {}

  status(): AiStatus {
    return { worker: this.state, ...(this.worker?.pid !== undefined && { pid: this.worker.pid }) }
  }

  onStatus(listener: (status: AiStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setState(state: AiStatus['worker']): void {
    this.state = state
    for (const listener of this.listeners) listener(this.status())
  }

  private send(worker: WorkerHandle, request: NewRequest): Promise<WorkerReply & { ok: true }> {
    const id = ++this.counter
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // No answer: the process is stuck. It is ended; the next request starts a new one.
        this.pending.delete(id)
        reject(new Error('The AI process did not answer in time.'))
        worker.kill()
      }, this.deps.requestTimeoutMs ?? AI_REQUEST_TIMEOUT_MS)
      this.pending.set(id, { resolve, reject, timer })
      worker.post({ ...request, id } as WorkerRequest)
    })
  }

  private onReply(reply: WorkerReply): void {
    const entry = this.pending.get(reply.id)
    if (!entry) return
    this.pending.delete(reply.id)
    clearTimeout(entry.timer)
    if (reply.ok) entry.resolve(reply)
    else entry.reject(new Error(reply.error))
  }

  private onExit(worker: WorkerHandle): void {
    if (this.worker !== worker) return
    this.worker = undefined
    this.setState('stopped')
    // Whoever waited gets to know, so that the request can be tried on a new process.
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      this.pending.delete(id)
      entry.reject(new CrashError())
    }
  }

  /** The process, started and with the model loaded; one start at a time. */
  private async ensureWorker(): Promise<WorkerHandle> {
    if (this.worker && this.state === 'ready') return this.worker
    if (this.starting) return this.starting
    this.starting = (async () => {
      const worker = this.deps.spawn()
      worker.onMessage((reply) => this.onReply(reply))
      worker.onExit(() => this.onExit(worker))
      this.worker = worker
      this.setState('starting')
      try {
        await this.send(worker, { type: 'load', dir: this.deps.store.dir })
      } catch (error) {
        worker.kill()
        if (this.worker === worker) {
          this.worker = undefined
          this.setState('stopped')
        }
        throw error
      }
      this.setState('ready')
      return worker
    })().finally(() => {
      this.starting = undefined
    })
    return this.starting
  }

  /** Ends the process after a time without requests. */
  private touch(): void {
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      if (this.pending.size === 0 && !this.starting) this.stop()
    }, this.deps.idleMs ?? AI_IDLE_MS)
  }

  /** Starts the process and loads the model, so that the next request is quick (does not wait; failures show at the request). */
  warmUp(): void {
    if (this.state === 'ready' || this.starting) return
    void this.ensureWorker().then(
      () => this.touch(),
      () => undefined,
    )
  }

  /** Ends the process (what it held in memory is free again). */
  stop(): void {
    clearTimeout(this.idleTimer)
    const worker = this.worker
    if (!worker) return
    // Not a crash: nobody waits for it, and `onExit` finds no process any more.
    this.worker = undefined
    this.setState('stopped')
    worker.kill()
  }

  async embed(texts: string[]): Promise<EmbedResult> {
    if (!(await this.deps.store.isReady())) return { status: 'no-model' }
    let last = 'unknown'
    // A crash during the request is tried once more on a new process.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const worker = await this.ensureWorker()
        const reply = await this.send(worker, { type: 'embed', texts })
        this.touch()
        return { status: 'ok', vectors: reply.vectors ?? [] }
      } catch (error) {
        last = (error as Error).message
        if (!(error instanceof CrashError)) break
      }
    }
    this.touch()
    return { status: 'failed', message: last }
  }

  /** Embeds a fixed sentence and says how it went (for the settings and for tests). */
  async selfTest(): Promise<SelfTestResult> {
    const start = performance.now()
    const result = await this.embed(['Datei auf den Server kopieren'])
    if (result.status !== 'ok') return result
    return {
      status: 'ok',
      dimension: result.vectors[0]?.length ?? 0,
      ms: Math.round(performance.now() - start),
      pid: this.worker?.pid,
    }
  }
}
