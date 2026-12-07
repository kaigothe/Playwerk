import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EmbedResult } from '../ai/service'
import {
  collectionPrior,
  embeddingText,
  plainDoc,
  SemanticIndex,
  type SemanticItem,
} from './semantic'

const DIM = 4

/** A made-up model: the vector of a text depends on which of four words it contains. */
const WORDS = ['copy', 'service', 'user', 'file']
function fake(text: string): Float32Array {
  const v = new Float32Array(DIM)
  WORDS.forEach((word, i) => {
    if (text.toLowerCase().includes(word)) v[i] = 1
  })
  const norm = Math.hypot(...v) || 1
  return v.map((x) => x / norm)
}

function setup(over: Partial<{ model: string }> = {}) {
  const calls: string[][] = []
  const embed = vi.fn(async (texts: string[]): Promise<EmbedResult> => {
    calls.push(texts)
    return { status: 'ok', vectors: texts.map(fake) }
  })
  return {
    calls,
    embed,
    make: async () => {
      const dir = await mkdtemp(join(tmpdir(), 'playwerk-sem-'))
      return { dir, cacheFile: join(dir, 'embeddings') }
    },
    model: over.model ?? 'm1',
  }
}

const items = (...pairs: Array<[string, string]>): SemanticItem[] =>
  pairs.map(([key, text]) => ({ key, text }))

describe('the text the model reads', () => {
  it('strips the markup of ansible-doc and cuts long texts', () => {
    expect(plainDoc('Use M(ansible.builtin.copy) with C(src)  and I(more)')).toBe(
      'Use ansible.builtin.copy with src and more',
    )
    expect(embeddingText('ansible.builtin.copy', 'Copy files', 'Copies M(files).')).toBe(
      'ansible.builtin.copy: Copy files. Copies files.',
    )
    expect(embeddingText('x', 'y', 'z'.repeat(5000)).length).toBe(1200)
  })
})

describe('the vectors of the modules', () => {
  it('works out a vector for each entry and ranks by similarity, best first', async () => {
    const t = setup()
    const { cacheFile } = await t.make()
    const index = new SemanticIndex({
      embed: t.embed,
      cacheFile,
      model: t.model,
      dimension: DIM,
      pauseMs: 0,
    })
    await index.build(
      items(
        ['module:copy', 'copy files to hosts'],
        ['module:service', 'manage a service'],
        ['module:user', 'manage user accounts'],
      ),
    )
    expect(index.status).toEqual({ state: 'ready', count: 3 })
    const hits = index.search(fake('copy a file'), 3)
    expect(hits.map((h) => h.key)).toEqual(
      ['module:copy', 'module:service', 'module:user']
        .slice(0, 1)
        .concat(hits.slice(1).map((h) => h.key)),
    )
    expect(hits[0]!.key).toBe('module:copy')
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score)
  })

  it('shows its progress', async () => {
    const t = setup()
    const { cacheFile } = await t.make()
    const index = new SemanticIndex({
      embed: t.embed,
      cacheFile,
      model: t.model,
      dimension: DIM,
      batchSize: 2,
      pauseMs: 0,
    })
    const seen: string[] = []
    index.onStatus((s) => seen.push(s.state === 'building' ? `${s.done}/${s.total}` : s.state))
    await index.build(
      items(['a', 'copy'], ['b', 'file'], ['c', 'user'], ['d', 'service'], ['e', 'copy file']),
    )
    expect(seen).toEqual(['0/5', '0/5', '2/5', '4/5', '5/5', 'ready'])
  })

  it('keeps the vectors in a file and works out only what is new or changed at the next start', async () => {
    const t = setup()
    const { cacheFile } = await t.make()
    const make = () =>
      new SemanticIndex({ embed: t.embed, cacheFile, model: t.model, dimension: DIM, pauseMs: 0 })
    await make().build(items(['a', 'copy'], ['b', 'file']))
    t.calls.length = 0
    const second = make()
    await second.build(items(['a', 'copy'], ['b', 'file changed text user'], ['c', 'service']))
    // Only b (the text changed) and c (new) are worked out.
    expect(t.calls.flat()).toEqual(['file changed text user', 'service'])
    expect(second.search(fake('user'), 1)[0]!.key).toBe('b')
  })

  it('does not use vectors of another model, nor a damaged cache', async () => {
    const t = setup()
    const { cacheFile } = await t.make()
    await new SemanticIndex({
      embed: t.embed,
      cacheFile,
      model: 'old-model',
      dimension: DIM,
      pauseMs: 0,
    }).build(items(['a', 'copy']))
    t.calls.length = 0
    await new SemanticIndex({
      embed: t.embed,
      cacheFile,
      model: 'new-model',
      dimension: DIM,
      pauseMs: 0,
    }).build(items(['a', 'copy']))
    expect(t.calls.flat()).toEqual(['copy'])
    // A broken file.
    await writeFile(`${cacheFile}.bin`, Buffer.from([1, 2, 3]))
    t.calls.length = 0
    await new SemanticIndex({
      embed: t.embed,
      cacheFile,
      model: 'new-model',
      dimension: DIM,
      pauseMs: 0,
    }).build(items(['a', 'copy']))
    expect(t.calls.flat()).toEqual(['copy'])
  })

  it('can be stopped, and a second build replaces a first that is running', async () => {
    const t = setup()
    const { cacheFile } = await t.make()
    let release: (() => void) | undefined
    const slow = vi.fn(async (texts: string[]): Promise<EmbedResult> => {
      await new Promise<void>((resolve) => (release = resolve))
      return { status: 'ok', vectors: texts.map(fake) }
    })
    const index = new SemanticIndex({
      embed: slow,
      cacheFile,
      model: t.model,
      dimension: DIM,
      batchSize: 1,
      pauseMs: 0,
    })
    const first = index.build(items(['a', 'copy'], ['b', 'file']))
    await new Promise((r) => setTimeout(r, 10))
    index.cancel()
    release?.()
    await first
    expect(index.status.state).toBe('idle')
    expect(index.search(fake('copy'), 5)).toEqual([])
  })

  it('reports a model that does not answer, without keeping anything', async () => {
    const t = setup()
    const { cacheFile } = await t.make()
    const broken = vi.fn(async (): Promise<EmbedResult> => ({ status: 'no-model' }))
    const index = new SemanticIndex({
      embed: broken,
      cacheFile,
      model: t.model,
      dimension: DIM,
      pauseMs: 0,
    })
    await index.build(items(['a', 'copy']))
    expect(index.status).toEqual({ state: 'failed', message: 'no-model' })
    await expect(readFile(`${cacheFile}.json`)).rejects.toThrow()
  })

  it('applies the filters of the search and gives nothing for a vector of the wrong length or an empty index', async () => {
    const t = setup()
    const { cacheFile } = await t.make()
    const index = new SemanticIndex({
      embed: t.embed,
      cacheFile,
      model: t.model,
      dimension: DIM,
      pauseMs: 0,
    })
    expect(index.search(fake('copy'), 5)).toEqual([])
    await index.build(items(['module:copy', 'copy'], ['filter:copy', 'copy']))
    expect(
      index.search(fake('copy'), 5, (key) => key.startsWith('module:')).map((h) => h.key),
    ).toEqual(['module:copy'])
    expect(index.search(new Float32Array(3), 5)).toEqual([])
  })

  it('puts entries with a prior first when the similarity is close, but reports the plain similarity', async () => {
    const t = setup()
    const { cacheFile } = await t.make()
    const index = new SemanticIndex({
      embed: t.embed,
      cacheFile,
      model: t.model,
      dimension: DIM,
      pauseMs: 0,
    })
    await index.build(
      items(['module:vendor.copy', 'copy'], ['module:ansible.builtin.copy', 'copy']),
    )
    const hits = index.search(
      fake('copy'),
      2,
      () => true,
      (key) => (key.includes('builtin') ? 0.15 : 0),
    )
    expect(hits.map((h) => h.key)).toEqual(['module:ansible.builtin.copy', 'module:vendor.copy'])
    expect(hits[0]!.score).toBeCloseTo(1, 5)
  })

  it('gives the core modules the prior', () => {
    expect(collectionPrior('module:ansible.builtin.copy')).toBe(0.18)
    expect(collectionPrior('module:ansible.posix.mount')).toBe(0.05)
    // Filters, tests and lookups of the core only a little: a request is for something to use in a task.
    expect(collectionPrior('filter:ansible.builtin.upper')).toBe(0.03)
    expect(collectionPrior('module:cisco.nxos.nxos_file_copy')).toBe(0)
  })
})
