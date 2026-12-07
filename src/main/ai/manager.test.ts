import { describe, expect, it, vi } from 'vitest'
import type { AiModelStatus } from '@shared/ai'
import { ModelManager } from './manager'
import { ModelError, type DownloadProgress, type ModelState, type ModelStore } from './store'

/** A store whose download the test controls. */
class FakeStore {
  dir = '/data/ai-models/x'
  disk: ModelState = { state: 'absent', doneBytes: 0, totalBytes: 100 }
  removed = 0
  /** Resolves or rejects the running download. */
  finish: ((error?: Error) => void) | undefined
  progressSink: ((progress: DownloadProgress) => void) | undefined
  signal: AbortSignal | undefined

  async state() {
    return this.disk
  }
  async isReady() {
    return this.disk.state === 'ready'
  }
  download(onProgress: (progress: DownloadProgress) => void, signal?: AbortSignal) {
    this.progressSink = onProgress
    this.signal = signal
    return new Promise<void>((resolve, reject) => {
      this.finish = (error) => {
        if (error) reject(error)
        else {
          this.disk = { state: 'ready', doneBytes: 100, totalBytes: 100 }
          resolve()
        }
      }
      signal?.addEventListener('abort', () => {
        this.disk = { state: 'partial', doneBytes: 40, totalBytes: 100 }
        reject(new ModelError('aborted', 'stopped'))
      })
    })
  }
  async remove() {
    this.removed++
    this.disk = { state: 'absent', doneBytes: 0, totalBytes: 100 }
  }
}

function setup(options: { enabled?: boolean; offered?: boolean } = {}) {
  const store = new FakeStore()
  let offered = options.offered ?? false
  const stopWorker = vi.fn()
  const manager = new ModelManager({
    store: store as unknown as ModelStore,
    stopWorker,
    enabled: async () => options.enabled ?? true,
    offered: async () => offered,
    markOffered: async () => {
      offered = true
    },
  })
  const seen: AiModelStatus['state'][] = []
  manager.onStatus((status) => seen.push(status.state))
  return { store, manager, stopWorker, seen, wasOffered: () => offered }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('the model on disk', () => {
  it('starts absent, and says where it is kept', async () => {
    const { manager } = setup()
    expect(await manager.refresh()).toMatchObject({ state: 'absent', dir: '/data/ai-models/x' })
  })

  it('downloads in the background with progress and ends ready', async () => {
    const { store, manager, seen } = setup()
    const started = await manager.start()
    expect(started.state).toBe('downloading')
    store.progressSink!({ doneBytes: 30, totalBytes: 100, file: 'a' })
    expect(manager.status()).toMatchObject({ state: 'downloading', doneBytes: 30, totalBytes: 100 })
    store.finish!()
    await tick()
    expect(manager.status()).toMatchObject({ state: 'ready', doneBytes: 100 })
    expect(seen.at(-1)).toBe('ready')
  })

  it('does not start a second download while one runs, nor when the model is ready', async () => {
    const { store, manager } = setup()
    const download = vi.spyOn(store, 'download')
    await manager.start()
    await manager.start()
    expect(download).toHaveBeenCalledTimes(1)
    store.finish!()
    await tick()
    await manager.start()
    expect(download).toHaveBeenCalledTimes(1)
  })

  it('stops on request: what arrived stays, the state is partial and the next start goes on', async () => {
    const { manager } = setup()
    await manager.start()
    const after = await manager.cancel()
    expect(after).toMatchObject({ state: 'partial', doneBytes: 40 })
    expect(after.error).toBeUndefined()
    await manager.start()
    expect(manager.status().state).toBe('downloading')
  })

  it('reports a failed download with the reason, and a new start is possible', async () => {
    const { store, manager } = setup()
    await manager.start()
    store.finish!(new ModelError('network', 'offline'))
    await tick()
    expect(manager.status()).toMatchObject({
      state: 'failed',
      error: 'network',
      message: 'offline',
    })
    await manager.start()
    expect(manager.status().state).toBe('downloading')
  })

  it('deletes the model: the process ends first, a running download stops, the files go', async () => {
    const { store, manager, stopWorker } = setup()
    await manager.start()
    const after = await manager.remove()
    expect(stopWorker).toHaveBeenCalled()
    expect(store.removed).toBe(1)
    expect(after.state).toBe('absent')
  })

  it('starts the download by itself only once, at the first opening of the explorer', async () => {
    const { manager, store, wasOffered } = setup()
    const download = vi.spyOn(store, 'download')
    expect((await manager.ensure()).state).toBe('downloading')
    expect(wasOffered()).toBe(true)
    // The user stops it; opening the explorer again does not start it again.
    await manager.cancel()
    expect((await manager.ensure()).state).toBe('partial')
    expect(download).toHaveBeenCalledTimes(1)
  })

  it('does nothing by itself when the AI search is switched off, or the model is there', async () => {
    const off = setup({ enabled: false })
    expect((await off.manager.ensure()).state).toBe('absent')
    expect(off.wasOffered()).toBe(false)
    const ready = setup()
    ready.store.disk = { state: 'ready', doneBytes: 100, totalBytes: 100 }
    expect((await ready.manager.ensure()).state).toBe('ready')
    expect(ready.wasOffered()).toBe(false)
  })
})
