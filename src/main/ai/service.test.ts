import { describe, expect, it } from 'vitest'
import type { ModelStore } from './store'
import type { WorkerReply, WorkerRequest } from './protocol'
import { AiService, type WorkerHandle } from './service'

class FakeWorker implements WorkerHandle {
  static all: FakeWorker[] = []
  pid: number
  killed = false
  received: WorkerRequest[] = []
  private messageListener: ((reply: WorkerReply) => void) | undefined
  private exitListener: (() => void) | undefined
  /** What the next requests do: answer, never answer, or crash. */
  behaviour: 'answer' | 'silent' | 'crash-on-embed' | 'fail-load' = 'answer'

  constructor(behaviour: FakeWorker['behaviour'] = 'answer') {
    this.pid = 1000 + FakeWorker.all.length
    this.behaviour = behaviour
    FakeWorker.all.push(this)
  }
  post(message: WorkerRequest): void {
    this.received.push(message)
    queueMicrotask(() => {
      if (this.killed) return
      if (this.behaviour === 'silent') return
      if (message.type === 'load') {
        if (this.behaviour === 'fail-load')
          return this.messageListener?.({ id: message.id, ok: false, error: 'no model files' })
        return this.messageListener?.({ id: message.id, ok: true, dimension: 4 })
      }
      if (this.behaviour === 'crash-on-embed') return this.crash()
      this.messageListener?.({
        id: message.id,
        ok: true,
        vectors: message.texts.map(() => new Float32Array([1, 0, 0, 0])),
      })
    })
  }
  onMessage(listener: (reply: WorkerReply) => void): void {
    this.messageListener = listener
  }
  onExit(listener: () => void): void {
    this.exitListener = listener
  }
  kill(): void {
    this.killed = true
    queueMicrotask(() => this.exitListener?.())
  }
  /** The process dies by itself. */
  crash(): void {
    this.killed = true
    this.exitListener?.()
  }
}

const store = (ready = true) =>
  ({ dir: '/models/x', isReady: () => Promise.resolve(ready) }) as unknown as ModelStore

function setup(
  options: { ready?: boolean; idleMs?: number; behaviours?: FakeWorker['behaviour'][] } = {},
) {
  FakeWorker.all = []
  const behaviours = [...(options.behaviours ?? [])]
  const service = new AiService({
    store: store(options.ready),
    spawn: () => new FakeWorker(behaviours.shift() ?? 'answer'),
    idleMs: options.idleMs ?? 60_000,
    requestTimeoutMs: 100,
  })
  return service
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('the process that runs the model', () => {
  it('starts on the first request, loads the model once, and answers', async () => {
    const service = setup()
    expect(service.status()).toEqual({ worker: 'stopped' })
    const result = await service.embed(['a', 'b'])
    expect(result.status).toBe('ok')
    if (result.status === 'ok') expect(result.vectors).toHaveLength(2)
    expect(service.status()).toMatchObject({ worker: 'ready', pid: 1000 })
    await service.embed(['c'])
    expect(FakeWorker.all).toHaveLength(1)
    expect(FakeWorker.all[0]!.received.filter((m) => m.type === 'load')).toEqual([
      expect.objectContaining({ dir: '/models/x' }),
    ])
  })

  it('starts only one process when requests come at the same time (never two models in memory)', async () => {
    const service = setup()
    const results = await Promise.all([
      service.embed(['a']),
      service.embed(['b']),
      service.embed(['c']),
    ])
    expect(results.every((r) => r.status === 'ok')).toBe(true)
    expect(FakeWorker.all).toHaveLength(1)
  })

  it('does nothing without a model: no process, a clear answer', async () => {
    const service = setup({ ready: false })
    expect(await service.embed(['a'])).toEqual({ status: 'no-model' })
    expect(FakeWorker.all).toHaveLength(0)
  })

  it('ends the process after a time without requests, and starts a new one for the next request', async () => {
    const service = setup({ idleMs: 30 })
    await service.embed(['a'])
    expect(service.status().worker).toBe('ready')
    await wait(80)
    expect(service.status()).toEqual({ worker: 'stopped' })
    expect(FakeWorker.all[0]!.killed).toBe(true)
    expect((await service.embed(['b'])).status).toBe('ok')
    expect(FakeWorker.all).toHaveLength(2)
  })

  it('does not end the process while a request is open', async () => {
    const service = setup({ idleMs: 20, behaviours: ['answer'] })
    await service.embed(['a'])
    // A slow request: the idle time must not run out in the middle of it.
    const worker = FakeWorker.all[0]!
    worker.behaviour = 'silent'
    const slow = service.embed(['b'])
    await wait(60)
    expect(worker.killed).toBe(false)
    await slow
  })

  it('goes on after a crash: the request that met it is tried on a new process', async () => {
    const service = setup({ behaviours: ['answer'] })
    await service.embed(['a'])
    FakeWorker.all[0]!.behaviour = 'crash-on-embed'
    const result = await service.embed(['b'])
    expect(result.status).toBe('ok')
    expect(FakeWorker.all).toHaveLength(2)
    expect(service.status().pid).toBe(1001)
  })

  it('goes on after the process was ended from outside, with the next request', async () => {
    const service = setup()
    await service.embed(['a'])
    FakeWorker.all[0]!.crash()
    expect(service.status()).toEqual({ worker: 'stopped' })
    expect((await service.embed(['b'])).status).toBe('ok')
    expect(FakeWorker.all).toHaveLength(2)
  })

  it('reports a failure when the process keeps crashing, and does not hang', async () => {
    const service = setup({ behaviours: ['crash-on-embed', 'crash-on-embed', 'answer'] })
    const result = await service.embed(['a'])
    // The first process loads, then crashes; the second does the same: two tries, then it gives up.
    expect(result).toMatchObject({ status: 'failed' })
    // The app is fine: the next request starts afresh.
    expect((await service.embed(['b'])).status).toBe('ok')
  })

  it('reports a model that cannot be loaded, and ends that process', async () => {
    const service = setup({ behaviours: ['fail-load'] })
    expect(await service.embed(['a'])).toEqual({ status: 'failed', message: 'no model files' })
    expect(FakeWorker.all[0]!.killed).toBe(true)
    expect(service.status()).toEqual({ worker: 'stopped' })
  })

  it('ends a process that does not answer, and says so', async () => {
    const service = setup({ behaviours: ['silent', 'answer'] })
    const result = await service.embed(['a'])
    expect(result).toMatchObject({ status: 'failed' })
    expect(FakeWorker.all[0]!.killed).toBe(true)
    expect((await service.embed(['b'])).status).toBe('ok')
  })

  it('tells the listeners when the state changes', async () => {
    const service = setup({ idleMs: 20 })
    const seen: string[] = []
    service.onStatus((status) => seen.push(status.worker))
    await service.embed(['a'])
    await wait(60)
    expect(seen).toEqual(['starting', 'ready', 'stopped'])
  })

  it('has a self test that says how long it took and what the vector was like', async () => {
    const service = setup()
    const result = await service.selfTest()
    expect(result).toMatchObject({ status: 'ok', dimension: 4, pid: 1000 })
  })
})
