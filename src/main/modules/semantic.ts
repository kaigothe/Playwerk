import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { EmbedResult } from '../ai/service'
import type { SemanticHit } from './hybrid'

/*
 * The meaning of every module: one vector for the text of each entry, worked out in the
 * background by the model and kept in a file, so that the next start needs only what changed.
 * A search takes the vector of the request and ranks the entries by cosine similarity (the
 * vectors have length 1, so that is their dot product).
 */

export interface SemanticItem {
  /** `type:name`. */
  key: string
  /** What the model reads: name, short description, description. */
  text: string
}

export type SemanticStatus =
  | { state: 'idle' }
  | { state: 'building'; done: number; total: number }
  | { state: 'ready'; count: number }
  | { state: 'failed'; message: string }

export interface SemanticDeps {
  embed: (texts: string[]) => Promise<EmbedResult>
  /** Base of the cache files (`<file>.json` and `<file>.bin`); asked for when used. */
  cacheFile: string | (() => string)
  /** Names the model, so that vectors of another model are never used. */
  model: string
  dimension: number
  /** Texts per request to the model. */
  batchSize?: number
  /** A pause between two requests, so that the computer is not kept busy; milliseconds. */
  pauseMs?: number
}

const CACHE_VERSION = 1
const DEFAULT_BATCH = 16
const DEFAULT_PAUSE_MS = 15
/**
 * Which entries come first when the similarity is close: the core modules (`ansible.builtin`) are what
 * a request in everyday language means; the modules of one vendor are many and similar to each other.
 * Measured with 30 requests against all 9 300 entries (test/integration/ai-search.test.ts): without it
 * 10 of 30 are right in the first 5, with the prior for modules 25. (0.15: 24, 0.18 and 0.22: 25.)
 */
export function collectionPrior(key: string): number {
  const colon = key.indexOf(':')
  const type = key.slice(0, colon)
  const name = key.slice(colon + 1)
  // A request in everyday language is for something to use in a task: a module. The many filters,
  // tests and lookups of the core would crowd the list otherwise.
  if (type !== 'module') return name.startsWith('ansible.builtin.') ? 0.03 : 0
  if (name.startsWith('ansible.builtin.')) return 0.18
  if (name.startsWith('ansible.')) return 0.05
  return 0
}

/** The text of an entry for the model: long documentation is cut (the start says what it is). */
export const MAX_EMBEDDING_CHARS = 1200

interface Meta {
  version: number
  model: string
  dimension: number
  keys: string[]
  hashes: string[]
}

const hashOf = (text: string): string => createHash('sha1').update(text).digest('hex').slice(0, 16)

/** Plain text from the Markdown-like markup of `ansible-doc` (`M(name)`, `C(code)`, `I(italic)` …). */
export function plainDoc(text: string): string {
  return text
    .replace(/\b[A-Z]\(([^)]*)\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The text the model reads for an entry. */
export function embeddingText(name: string, short: string, text: string): string {
  const body = plainDoc([short, text].filter(Boolean).join('. '))
  return `${name}: ${body}`.slice(0, MAX_EMBEDDING_CHARS)
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class SemanticIndex {
  private keys: string[] = []
  private vectors = new Float32Array(0)
  private current: SemanticStatus = { state: 'idle' }
  private generation = 0
  private readonly listeners = new Set<(status: SemanticStatus) => void>()

  constructor(private readonly deps: SemanticDeps) {}

  private base(): string {
    return typeof this.deps.cacheFile === 'function' ? this.deps.cacheFile() : this.deps.cacheFile
  }

  get status(): SemanticStatus {
    return this.current
  }

  onStatus(listener: (status: SemanticStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(status: SemanticStatus): void {
    this.current = status
    for (const listener of this.listeners) listener(status)
  }

  /** Stops what is being worked out (the next `build` starts afresh). */
  cancel(): void {
    this.generation++
    if (this.current.state === 'building') this.set({ state: 'idle' })
  }

  /** Forgets the vectors (the model was deleted or the search switched off). */
  clear(): void {
    this.cancel()
    this.keys = []
    this.vectors = new Float32Array(0)
    this.set({ state: 'idle' })
  }

  private async readCache(): Promise<Map<string, { hash: string; vector: Float32Array }>> {
    const known = new Map<string, { hash: string; vector: Float32Array }>()
    try {
      const meta = JSON.parse(await readFile(`${this.base()}.json`, 'utf8')) as Meta
      if (
        meta.version !== CACHE_VERSION ||
        meta.model !== this.deps.model ||
        meta.dimension !== this.deps.dimension
      )
        return known
      const data = await readFile(`${this.base()}.bin`)
      const floats = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
      if (floats.length !== meta.keys.length * meta.dimension) return known
      meta.keys.forEach((key, i) =>
        known.set(key, {
          hash: meta.hashes[i]!,
          vector: floats.slice(i * meta.dimension, (i + 1) * meta.dimension),
        }),
      )
    } catch {
      // No cache, or one that cannot be read: everything is worked out again.
    }
    return known
  }

  private async writeCache(keys: string[], hashes: string[], vectors: Float32Array): Promise<void> {
    try {
      await mkdir(dirname(this.base()), { recursive: true })
      const meta: Meta = {
        version: CACHE_VERSION,
        model: this.deps.model,
        dimension: this.deps.dimension,
        keys,
        hashes,
      }
      const bin = `${this.base()}.bin`
      const json = `${this.base()}.json`
      await writeFile(
        `${bin}.tmp`,
        Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength),
      )
      await writeFile(`${json}.tmp`, JSON.stringify(meta))
      // The data first, then the description of it: a break in between leaves a cache that does not match and is not used.
      await rename(`${bin}.tmp`, bin)
      await rename(`${json}.tmp`, json)
    } catch {
      // Not kept: the next start works it out again.
    }
  }

  /**
   * Works out the vectors of the items that are new or changed and keeps all of them. Runs in the
   * background; returns when done (or stopped). A second call stops the first.
   */
  async build(items: readonly SemanticItem[]): Promise<void> {
    const generation = ++this.generation
    const stale = () => generation !== this.generation
    const dimension = this.deps.dimension
    this.set({ state: 'building', done: 0, total: items.length })
    const known = await this.readCache()
    if (stale()) return
    const hashes = items.map((item) => hashOf(item.text))
    const vectors = new Float32Array(items.length * dimension)
    const missing: number[] = []
    items.forEach((item, i) => {
      const cached = known.get(item.key)
      if (cached && cached.hash === hashes[i]) vectors.set(cached.vector, i * dimension)
      else missing.push(i)
    })
    let done = items.length - missing.length
    this.set({ state: 'building', done, total: items.length })

    const batch = this.deps.batchSize ?? DEFAULT_BATCH
    let sinceSave = 0
    for (let at = 0; at < missing.length; at += batch) {
      if (stale()) return
      const part = missing.slice(at, at + batch)
      const result = await this.deps.embed(part.map((i) => items[i]!.text))
      if (stale()) return
      if (result.status !== 'ok' || result.vectors.length !== part.length) {
        return this.set({
          state: 'failed',
          message: result.status === 'failed' ? result.message : result.status,
        })
      }
      part.forEach((itemIndex, k) => vectors.set(result.vectors[k]!, itemIndex * dimension))
      done += part.length
      sinceSave += part.length
      this.set({ state: 'building', done, total: items.length })
      // A long job is kept now and then, so that a stop does not lose it all.
      if (sinceSave >= 1500) {
        sinceSave = 0
        const partial = new Set(missing.slice(at + batch))
        const keep = items.map((_, i) => i).filter((i) => !partial.has(i))
        const pv = new Float32Array(keep.length * dimension)
        keep.forEach((i, j) =>
          pv.set(vectors.subarray(i * dimension, (i + 1) * dimension), j * dimension),
        )
        await this.writeCache(
          keep.map((i) => items[i]!.key),
          keep.map((i) => hashes[i]!),
          pv,
        )
      }
      await sleep(this.deps.pauseMs ?? DEFAULT_PAUSE_MS)
    }
    if (stale()) return
    this.keys = items.map((item) => item.key)
    this.vectors = vectors
    await this.writeCache(this.keys, hashes, vectors)
    this.set({ state: 'ready', count: items.length })
  }

  /**
   * The entries nearest to a request (its vector has length 1), best first. `prior` adds to the
   * similarity of an entry for the order only (core modules before the many of one vendor); the
   * score of a hit stays the plain similarity.
   */
  search(
    query: Float32Array,
    limit: number,
    accepts: (key: string) => boolean = () => true,
    prior: (key: string) => number = () => 0,
  ): SemanticHit[] {
    const d = this.deps.dimension
    if (query.length !== d || this.keys.length === 0) return []
    const scores: Array<SemanticHit & { order: number }> = []
    for (let i = 0; i < this.keys.length; i++) {
      const key = this.keys[i]!
      if (!accepts(key)) continue
      let dot = 0
      const base = i * d
      for (let j = 0; j < d; j++) dot += query[j]! * this.vectors[base + j]!
      scores.push({ key, score: dot, order: dot + prior(key) })
    }
    return scores
      .sort((a, b) => b.order - a.order)
      .slice(0, limit)
      .map(({ key, score }) => ({ key, score }))
  }
}
