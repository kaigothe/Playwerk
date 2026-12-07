import { beforeAll, describe, expect, it } from 'vitest'
import { createEmbedder, type Embedder } from '../../src/main/ai/embedder'
import { BEKKO_A8M } from '../../src/main/ai/model'
import { ensureAiModel } from './ai-model'

/** Needs the real model (164 MB): see `ai-model.ts`. */
const dir = await ensureAiModel()
const dot = (a: Float32Array, b: Float32Array) =>
  a.reduce((sum, value, i) => sum + value * b[i]!, 0)

describe.skipIf(!dir)('the model', () => {
  let embedder: Embedder

  beforeAll(async () => {
    embedder = await createEmbedder(dir!)
  }, 120_000)

  it('gives a vector of the expected length, scaled to length 1', async () => {
    const vector = await embedder.embed('Dienst neu starten')
    expect(vector).toHaveLength(BEKKO_A8M.dimension)
    expect(embedder.dimension).toBe(BEKKO_A8M.dimension)
    expect(dot(vector, vector)).toBeCloseTo(1, 4)
  })

  it('gives the same vector for the same text', async () => {
    const a = await embedder.embed('copy a file to the server')
    const b = await embedder.embed('copy a file to the server')
    expect(dot(a, b)).toBeCloseTo(1, 5)
  })

  it('puts a request in everyday language near the module that does it, in German and English', async () => {
    const docs = {
      copy: await embedder.embed('ansible.builtin.copy: Copy files to remote locations'),
      service: await embedder.embed('ansible.builtin.service: Manage services'),
      user: await embedder.embed('ansible.builtin.user: Manage user accounts'),
    }
    const best = async (query: string) => {
      const q = await embedder.embed(query)
      return Object.entries(docs).sort((x, y) => dot(q, y[1]) - dot(q, x[1]))[0]![0]
    }
    expect(await best('Datei auf Server kopieren')).toBe('copy')
    expect(await best('upload a file to the remote machine')).toBe('copy')
    expect(await best('Dienst neu starten')).toBe('service')
    expect(await best('restart a service')).toBe('service')
    expect(await best('Benutzerkonto anlegen')).toBe('user')
  })

  it('answers a short request in well under 300 ms', async () => {
    const times: number[] = []
    for (let i = 0; i < 10; i++) {
      const start = performance.now()
      await embedder.embed('Paket installieren')
      times.push(performance.now() - start)
    }
    times.sort((a, b) => a - b)
    expect(times[5]!).toBeLessThan(300)
  })

  it('takes a very long text (it is cut) and an empty one', async () => {
    const long = await embedder.embed('copy files '.repeat(5000))
    expect(long).toHaveLength(BEKKO_A8M.dimension)
    expect(await embedder.embed('')).toHaveLength(BEKKO_A8M.dimension)
  })
})
