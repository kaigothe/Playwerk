import type { AiModelStatus, AiWorkerStatus } from '@shared/ai'
import type { AiSearchState } from '@shared/modules'
import type { EmbedResult } from '../ai/service'
import type { SemanticHit } from './hybrid'
import {
  collectionPrior,
  type SemanticIndex,
  type SemanticItem,
  type SemanticStatus,
} from './semantic'

/*
 * The search by meaning as the module explorer uses it: it knows when the model, the process that
 * runs it and the vectors of the modules are all ready, works the vectors out when they can be,
 * and answers a request with the nearest entries. Where something is missing the answer says so
 * and the search stays a search by words.
 */

export interface AiSearchDeps {
  embed: (texts: string[]) => Promise<EmbedResult>
  warmUp: () => void
  worker: () => AiWorkerStatus
  onWorker: (listener: (status: AiWorkerStatus) => void) => () => void
  model: () => AiModelStatus
  onModel: (listener: (status: AiModelStatus) => void) => () => void
  index: SemanticIndex
}

export class AiSearch {
  private enabled = true
  private items: SemanticItem[] | undefined
  private readonly listeners = new Set<(state: AiSearchState) => void>()
  private last: string

  constructor(private readonly deps: AiSearchDeps) {
    this.last = JSON.stringify(this.state())
    deps.onWorker(() => this.changed())
    deps.onModel(() => {
      this.maybeBuild()
      this.changed()
    })
    deps.index.onStatus(() => this.changed())
  }

  /** The AI search is switched on or off (in the settings). */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (enabled) this.maybeBuild()
    else this.deps.index.clear()
    this.changed()
  }

  /** The index of the modules is ready: their meaning is worked out as soon as that is possible. */
  onIndex(items: SemanticItem[]): void {
    this.items = items
    this.maybeBuild()
  }

  private maybeBuild(): void {
    if (!this.items) return
    const status: SemanticStatus = this.deps.index.status
    if (!this.enabled || this.deps.model().state !== 'ready') {
      // The model is gone or the search is off: what was worked out is let go.
      if (status.state !== 'idle') this.deps.index.clear()
      return
    }
    if (status.state === 'building') return
    void this.deps.index.build(this.items)
  }

  state(): AiSearchState {
    if (!this.enabled || this.deps.model().state !== 'ready') return { state: 'off' }
    const meaning = this.deps.index.status
    if (meaning.state === 'building')
      return { state: 'indexing', done: meaning.done, total: meaning.total }
    if (meaning.state !== 'ready')
      return { state: 'indexing', done: 0, total: this.items?.length ?? 0 }
    return this.deps.worker().worker === 'ready' ? { state: 'ready' } : { state: 'warming' }
  }

  onChange(listener: (state: AiSearchState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    const state = this.state()
    const text = JSON.stringify(state)
    if (text === this.last) return
    this.last = text
    for (const listener of this.listeners) listener(state)
  }

  /** The entries nearest to a request, or why there are none (the answer then stays by words). */
  async rank(
    query: string,
    accepts: (key: string) => boolean,
    limit = 30,
  ): Promise<{ state: AiSearchState; hits: SemanticHit[] }> {
    const state = this.state()
    if (state.state === 'warming') {
      // The process starts now; the window asks again when it is there.
      this.deps.warmUp()
      return { state, hits: [] }
    }
    if (state.state !== 'ready') return { state, hits: [] }
    const result = await this.deps.embed([query])
    if (result.status !== 'ok' || !result.vectors[0]) {
      // The process went away in the meantime: it starts again, the next answer has the meaning.
      this.deps.warmUp()
      return { state: { state: 'warming' }, hits: [] }
    }
    return {
      state,
      hits: this.deps.index.search(result.vectors[0], limit, accepts, collectionPrior),
    }
  }
}
