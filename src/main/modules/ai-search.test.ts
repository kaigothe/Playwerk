import { describe, expect, it, vi } from 'vitest'
import type { AiModelStatus, AiWorkerStatus } from '@shared/ai'
import type { AiSearchState } from '@shared/modules'
import type { EmbedResult } from '../ai/service'
import { AiSearch } from './ai-search'
import type { SemanticHit } from './hybrid'
import type { SemanticIndex, SemanticItem, SemanticStatus } from './semantic'

class FakeIndex {
  status: SemanticStatus = { state: 'idle' }
  built: SemanticItem[][] = []
  cleared = 0
  private listeners = new Set<(s: SemanticStatus) => void>()
  hits: SemanticHit[] = []
  onStatus(listener: (s: SemanticStatus) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  set(status: SemanticStatus) {
    this.status = status
    for (const l of this.listeners) l(status)
  }
  async build(items: SemanticItem[]) {
    this.built.push(items)
    this.set({ state: 'building', done: 0, total: items.length })
  }
  clear() {
    this.cleared++
    this.set({ state: 'idle' })
  }
  search() {
    return this.hits
  }
}

function setup() {
  const index = new FakeIndex()
  let worker: AiWorkerStatus = { worker: 'stopped' }
  let model: AiModelStatus = { state: 'ready', doneBytes: 1, totalBytes: 1, dir: '/m' }
  const workerListeners = new Set<(s: AiWorkerStatus) => void>()
  const modelListeners = new Set<(s: AiModelStatus) => void>()
  const embed = vi.fn(async (): Promise<EmbedResult> => ({
    status: 'ok',
    vectors: [new Float32Array(4)],
  }))
  const warmUp = vi.fn()
  const search = new AiSearch({
    embed,
    warmUp,
    worker: () => worker,
    onWorker: (l) => (workerListeners.add(l), () => workerListeners.delete(l)),
    model: () => model,
    onModel: (l) => (modelListeners.add(l), () => modelListeners.delete(l)),
    index: index as unknown as SemanticIndex,
  })
  const states: AiSearchState[] = []
  search.onChange((s) => states.push(s))
  return {
    search,
    index,
    embed,
    warmUp,
    states,
    setWorker: (next: AiWorkerStatus) => {
      worker = next
      for (const l of workerListeners) l(next)
    },
    setModel: (next: Partial<AiModelStatus>) => {
      model = { ...model, ...next }
      for (const l of modelListeners) l(model)
    },
  }
}

const items = (n: number): SemanticItem[] =>
  Array.from({ length: n }, (_, i) => ({ key: `module:m${i}`, text: `m${i}` }))

describe('the AI search of the explorer', () => {
  it('is off while the model is not there, and while the search is switched off', () => {
    const t = setup()
    t.setModel({ state: 'absent' })
    expect(t.search.state()).toEqual({ state: 'off' })
    t.setModel({ state: 'ready' })
    t.search.setEnabled(false)
    expect(t.search.state()).toEqual({ state: 'off' })
  })

  it('works the vectors out as soon as the module index and the model are there', () => {
    const t = setup()
    t.search.onIndex(items(5))
    expect(t.index.built).toHaveLength(1)
    expect(t.search.state()).toEqual({ state: 'indexing', done: 0, total: 5 })
  })

  it('waits for the model: nothing is worked out until it is downloaded', () => {
    const t = setup()
    t.setModel({ state: 'downloading' })
    t.search.onIndex(items(5))
    expect(t.index.built).toHaveLength(0)
    t.setModel({ state: 'ready' })
    expect(t.index.built).toHaveLength(1)
  })

  it('does not start a second job while one runs', () => {
    const t = setup()
    t.search.onIndex(items(5))
    t.setModel({ state: 'ready' })
    expect(t.index.built).toHaveLength(1)
  })

  it('lets go of the vectors when the search is switched off or the model is deleted, and works them out again when it is back', () => {
    const t = setup()
    t.search.onIndex(items(3))
    t.index.set({ state: 'ready', count: 3 })
    t.search.setEnabled(false)
    expect(t.index.cleared).toBe(1)
    t.search.setEnabled(true)
    expect(t.index.built).toHaveLength(2)
    t.index.set({ state: 'ready', count: 3 })
    t.setModel({ state: 'absent' })
    expect(t.index.cleared).toBe(2)
  })

  it('says warming while the process is not up, ready when it is, and tells the window about each change', () => {
    const t = setup()
    t.search.onIndex(items(3))
    t.index.set({ state: 'ready', count: 3 })
    expect(t.search.state()).toEqual({ state: 'warming' })
    t.setWorker({ worker: 'ready', pid: 1 })
    expect(t.search.state()).toEqual({ state: 'ready' })
    t.setWorker({ worker: 'ready', pid: 2 })
    expect(t.states.map((s) => s.state)).toEqual(['indexing', 'warming', 'ready'])
  })

  it('starts the process and gives no hits when it is not up; ranks when it is', async () => {
    const t = setup()
    t.search.onIndex(items(3))
    t.index.set({ state: 'ready', count: 3 })
    const warming = await t.search.rank('copy', () => true)
    expect(warming).toEqual({ state: { state: 'warming' }, hits: [] })
    expect(t.warmUp).toHaveBeenCalled()
    expect(t.embed).not.toHaveBeenCalled()

    t.setWorker({ worker: 'ready', pid: 1 })
    t.index.hits = [{ key: 'module:m1', score: 0.5 }]
    const ranked = await t.search.rank('copy', () => true)
    expect(ranked).toEqual({ state: { state: 'ready' }, hits: [{ key: 'module:m1', score: 0.5 }] })
    expect(t.embed).toHaveBeenCalledWith(['copy'])
  })

  it('answers by words (warming) when the process went away between the check and the request', async () => {
    const t = setup()
    t.search.onIndex(items(3))
    t.index.set({ state: 'ready', count: 3 })
    t.setWorker({ worker: 'ready', pid: 1 })
    t.embed.mockResolvedValueOnce({ status: 'failed', message: 'crashed' })
    expect(await t.search.rank('copy', () => true)).toEqual({
      state: { state: 'warming' },
      hits: [],
    })
    expect(t.warmUp).toHaveBeenCalled()
  })

  it('has no hits while the vectors are being worked out', async () => {
    const t = setup()
    t.search.onIndex(items(3))
    t.setWorker({ worker: 'ready', pid: 1 })
    const result = await t.search.rank('copy', () => true)
    expect(result.state).toMatchObject({ state: 'indexing' })
    expect(result.hits).toEqual([])
  })
})
