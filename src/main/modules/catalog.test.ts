import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IndexStatus } from '@shared/modules'
import type { Controller } from '../bridge/controller'
import { collectionVersions, ModuleCatalog, type CatalogDeps } from './catalog'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'playwerk-catalog-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const ok = (stdout: string) => ({ stdout, stderr: '', exitCode: 0 })
const fail = () => ({ stdout: '', stderr: 'boom', exitCode: 1 })

/** A tiny Ansible: three collections, one of which cannot be listed, one module that breaks `ansible-doc`. */
function fakeAnsible(options: { galaxy?: boolean } = {}) {
  const calls: string[][] = []
  const lists: Record<string, Record<string, string>> = {
    'ansible.builtin': { 'ansible.builtin.copy': 'Copy files to remote locations' },
    'c.d': {
      'c.d.good': 'A good module',
      'c.d.broken': 'This one breaks ansible-doc',
      'c.d.other': 'Another',
    },
  }
  const controller = {
    kind: 'local',
    run: (cmd: string, args: readonly string[]) => {
      calls.push([cmd, ...args])
      if (cmd === 'galaxy')
        return Promise.resolve(
          ok(
            JSON.stringify({ '/x': { 'c.d': { version: '1.0.0' }, 'a.b': { version: '2.0.0' } } }),
          ),
        )
      if (args[0] === '--version') return Promise.resolve(ok('ansible-doc [core 2.22.0]\n'))
      const type = args[1]!
      if (args.includes('--list')) {
        const collection = args[4]
        // Everything at once fails (one broken collection), collection by collection works except a.b.
        if (collection === undefined || collection === 'a.b') return Promise.resolve(fail())
        return Promise.resolve(
          ok(JSON.stringify(type === 'module' ? (lists[collection] ?? {}) : {})),
        )
      }
      // Details: `-t type --json names…`
      const names = args.slice(3)
      if (names.includes('c.d.broken') && names.length > 1) return Promise.resolve(fail())
      if (names.includes('c.d.broken')) return Promise.resolve(fail())
      const out: Record<string, unknown> = {}
      for (const name of names)
        out[name] = {
          doc: {
            short_description: 'short',
            description: [`The words of ${name.split('.').pop()} are alpha beta`],
            options: { frobnicate: { type: 'str' } },
          },
          examples: '- name: x\n',
        }
      return Promise.resolve(ok(JSON.stringify(out)))
    },
    which: () => Promise.resolve(undefined),
    toControllerPath: (path: string) => Promise.resolve(path),
    realPath: (path: string) => Promise.resolve(path),
  } as unknown as Controller
  const catalog = (extra: Partial<CatalogDeps> = {}) =>
    new ModuleCatalog({
      controller: () => Promise.resolve(controller),
      findTool: (tool) =>
        Promise.resolve(
          tool === 'ansible-doc' ? 'doc' : options.galaxy === false ? undefined : 'galaxy',
        ),
      env: () => Promise.resolve(undefined),
      cwd: () => Promise.resolve(undefined),
      cacheFile: join(dir, 'cache', 'index.json'),
      batchSize: 10,
      ...extra,
    })
  return { calls, catalog }
}

async function ready(catalog: ModuleCatalog): Promise<IndexStatus> {
  const seen: IndexStatus[] = []
  catalog.subscribe((status) => seen.push(status))
  await catalog.query({ query: '' })
  for (
    let i = 0;
    i < 400 && catalog.status.state !== 'ready' && catalog.status.state !== 'failed';
    i++
  )
    await new Promise((resolve) => setTimeout(resolve, 10))
  return catalog.status
}

describe('collectionVersions', () => {
  it('lists name@version once, whichever path the collection is in', () => {
    expect(
      collectionVersions(
        'warning\n' +
          JSON.stringify({
            '/a': { 'x.y': { version: '1' } },
            '/b': { 'x.y': { version: '1' }, 'z.w': {} },
          }),
      ),
    ).toEqual(['x.y@1', 'z.w@?'])
    expect(collectionVersions('nothing')).toEqual([])
  })
})

describe('ModuleCatalog', () => {
  it('reads collection by collection when the whole list fails, counts what it could not read, and keeps going', async () => {
    const { catalog } = fakeAnsible()
    const index = catalog()
    const status = await ready(index)
    expect(status).toMatchObject({ state: 'ready', fromCache: false })
    // Per plugin type the list is read per collection; the module list lacks a.b (once per type: 8 types).
    expect(status.state === 'ready' && status.problems).toBeGreaterThanOrEqual(1)
    const all = await index.query({ query: '' })
    expect(all.hits.map((hit) => hit.name)).toEqual([
      'ansible.builtin.copy',
      'c.d.broken',
      'c.d.good',
      'c.d.other',
    ])
    expect(all.collections).toEqual([
      { name: 'ansible.builtin', count: 1 },
      { name: 'c.d', count: 3 },
    ])
  })

  it('finds by the text of the documentation, even though one module could not be read', async () => {
    const { catalog } = fakeAnsible()
    const index = catalog()
    await ready(index)
    expect(
      (await index.query({ query: 'alpha beta frobnicate' })).hits.map((hit) => hit.name),
    ).toEqual(expect.arrayContaining(['c.d.good', 'c.d.other', 'ansible.builtin.copy']))
    // The broken one is still listed, found by its name and short description.
    expect((await index.query({ query: 'breaks' })).hits.map((hit) => hit.name)).toEqual([
      'c.d.broken',
    ])
  })

  it('keeps the index in a file and reads it from there next time, while nothing changed', async () => {
    const first = fakeAnsible()
    await ready(first.catalog())
    expect(JSON.parse(await readFile(join(dir, 'cache', 'index.json'), 'utf8'))).toMatchObject({
      version: 1,
      entries: expect.any(Array),
    })

    const second = fakeAnsible()
    const index = second.catalog()
    expect(await ready(index)).toMatchObject({ state: 'ready', fromCache: true })
    // Only the version and the collections were asked: no list, no texts.
    expect(second.calls.some((call) => call.includes('--list'))).toBe(false)
    expect((await index.query({ query: 'alpha' })).hits.length).toBeGreaterThan(0)
  })

  it('reads everything again when asked, or when a collection changed', async () => {
    const first = fakeAnsible()
    await ready(first.catalog())
    const again = fakeAnsible()
    const index = again.catalog()
    await ready(index)
    await index.rebuild()
    for (let i = 0; i < 400 && !again.calls.some((call) => call.includes('--list')); i++)
      await new Promise((resolve) => setTimeout(resolve, 10))
    expect(again.calls.some((call) => call.includes('--list'))).toBe(true)
  })

  it('says so when ansible-doc is not there', async () => {
    const index = new ModuleCatalog({
      controller: () => Promise.reject(new Error('no')),
      findTool: () => Promise.resolve(undefined),
      env: () => Promise.resolve(undefined),
      cwd: () => Promise.resolve(undefined),
      cacheFile: join(dir, 'x.json'),
    })
    expect((await index.query({ query: 'copy' })).status).toEqual({ state: 'no-ansible' })
    expect(await index.detail('ansible.builtin.copy')).toEqual({ status: 'no-ansible' })
  })

  it('gives the details of one module, and refuses a name that is no module name', async () => {
    const { catalog } = fakeAnsible()
    const index = catalog()
    await ready(index)
    const reply = await index.detail('c.d.good')
    expect(reply).toMatchObject({ status: 'ok', detail: { name: 'c.d.good', collection: 'c.d' } })
    expect(await index.detail('../etc/passwd')).toEqual({ status: 'not-found' })
    expect(await index.detail('c.d.broken')).toEqual({ status: 'not-found' })
  })
})

describe('ModuleCatalog with the search by meaning', () => {
  const meaningOf = (...keys: Array<[string, number]>) => ({
    state: { state: 'ready' as const },
    hits: keys.map(([key, score]) => ({ key, score })),
  })

  it('tells the search by meaning about every entry with its text, once the index is read, also from the cache', async () => {
    const { catalog } = fakeAnsible()
    const seen: Array<Array<{ key: string; text: string }>> = []
    const semantic = {
      onIndex: (items: Array<{ key: string; text: string }>) => seen.push(items),
      rank: async () => ({ state: { state: 'off' as const }, hits: [] }),
    }
    await ready(catalog({ semantic }))
    expect(seen).toHaveLength(1)
    const copy = seen[0]!.find((item) => item.key === 'module:ansible.builtin.copy')!
    // The name, the short description and the text of the documentation (the markup stripped).
    expect(copy.text).toContain('ansible.builtin.copy:')
    expect(copy.text).toContain('alpha beta')
    // A second catalog reads the cache and tells it as well.
    await ready(catalog({ semantic }))
    expect(seen).toHaveLength(2)
    expect(seen[1]!.map((item) => item.key)).toEqual(seen[0]!.map((item) => item.key))
  })

  it('merges the hits by words with those by meaning and says which only the meaning found', async () => {
    const { catalog } = fakeAnsible()
    const index = catalog({
      semantic: {
        onIndex: () => undefined,
        // A request in everyday language: the words find nothing, the meaning finds copy.
        rank: async () => meaningOf(['module:ansible.builtin.copy', 0.5], ['module:c.d.good', 0.4]),
      },
    })
    await ready(index)
    const reply = await index.query({ query: 'put the thing on the machine' })
    expect(reply.ai).toEqual({ state: 'ready' })
    expect(reply.hits.map((hit) => hit.name)).toEqual(['ansible.builtin.copy', 'c.d.good'])
    expect(reply.aiHits).toEqual(['module:ansible.builtin.copy', 'module:c.d.good'])
    expect(reply.total).toBe(2)
  })

  it('puts what both lists have before what only one has, and does not mark it as found by meaning alone', async () => {
    const { catalog } = fakeAnsible()
    const index = catalog({
      semantic: {
        onIndex: () => undefined,
        rank: async () =>
          meaningOf(['module:c.d.other', 0.45], ['module:ansible.builtin.copy', 0.4]),
      },
    })
    await ready(index)
    // "alpha" is in the text of every module: the words find all of them.
    const reply = await index.query({ query: 'alpha' })
    expect(reply.hits.map((hit) => hit.name)).toContain('c.d.other')
    expect(reply.aiHits).toEqual([])
    const names = reply.hits.map((hit) => hit.name)
    expect(names.indexOf('c.d.other')).toBeLessThan(names.indexOf('c.d.good'))
  })

  it('stays a search by words, and says why, when the meaning is not there (off, warming, indexing)', async () => {
    const { catalog } = fakeAnsible()
    for (const state of [
      { state: 'off' as const },
      { state: 'warming' as const },
      { state: 'indexing' as const, done: 3, total: 10 },
    ]) {
      const index = catalog({
        semantic: { onIndex: () => undefined, rank: async () => ({ state, hits: [] }) },
      })
      await ready(index)
      const reply = await index.query({ query: 'copy' })
      expect(reply.ai).toEqual(state)
      expect(reply.hits.map((hit) => hit.name)).toContain('ansible.builtin.copy')
      expect(reply.aiHits).toBeUndefined()
    }
  })

  it('does not ask the meaning for the plain list, and hands the filters to it', async () => {
    const { catalog } = fakeAnsible()
    const asked: string[] = []
    let accepted: string[] = []
    const index = catalog({
      semantic: {
        onIndex: () => undefined,
        rank: async (query, accepts) => {
          asked.push(query)
          accepted = ['module:ansible.builtin.copy', 'module:c.d.good', 'filter:x.y.z'].filter(
            accepts,
          )
          return meaningOf()
        },
      },
    })
    await ready(index)
    await index.query({ query: '' })
    await index.query({ query: '  ' })
    expect(asked).toEqual([])
    await index.query({ query: 'something', collection: 'c.d', type: 'module' })
    expect(asked).toEqual(['something'])
    expect(accepted).toEqual(['module:c.d.good'])
  })

  it('answers by words only without a search by meaning', async () => {
    const { catalog } = fakeAnsible()
    const index = catalog()
    await ready(index)
    expect((await index.query({ query: 'copy' })).ai).toEqual({ state: 'off' })
  })
})
