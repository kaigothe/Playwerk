import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LocalController } from '../../src/main/bridge/local-controller'
import { ModuleCatalog } from '../../src/main/modules/catalog'
import { hasCommand, isCI } from './helpers'

const available = await hasCommand('ansible-doc')
const env = process.env as Record<string, string>
const controller = new LocalController(env)

/** The real `ansible-doc` of this machine. Skipped without it, never in CI. */
describe.skipIf(!available && !isCI)('module explorer with the local Ansible', () => {
  let dir: string
  let catalog: ModuleCatalog

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'playwerk-modules-'))
    catalog = new ModuleCatalog({
      controller: () => Promise.resolve(controller),
      findTool: (tool) => controller.which(tool),
      env: () => Promise.resolve(env),
      cwd: () => Promise.resolve(undefined),
      cacheFile: join(dir, 'index.json'),
    })
    await catalog.query({ query: '' })
    const started = Date.now()
    while (catalog.status.state !== 'ready') {
      if (catalog.status.state === 'failed' || Date.now() - started > 8 * 60_000)
        throw new Error(`index did not become ready: ${JSON.stringify(catalog.status)}`)
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }, 9 * 60_000)

  afterAll(() => rm(dir, { recursive: true, force: true }))

  it('builds an index of the installed modules without an error, and finds ansible.builtin.copy', async () => {
    const status = catalog.status
    expect(status.state === 'ready' && status.count).toBeGreaterThan(50)
    const reply = await catalog.query({ query: 'copy' })
    expect(reply.hits[0]?.name).toBe('ansible.builtin.copy')
    expect(reply.collections.some((collection) => collection.name === 'ansible.builtin')).toBe(true)
  })

  it('finds a module by what the text says, and forgives a typing error', async () => {
    const reply = await catalog.query({ query: 'manages apt pakages' })
    expect(reply.hits.map((hit) => hit.name)).toContain('ansible.builtin.apt')
  })

  it('searches in under 50 ms', async () => {
    for (const query of ['copy', 'install package', 'tmplate', 'user']) {
      await catalog.query({ query })
      const started = performance.now()
      await catalog.query({ query })
      expect(performance.now() - started).toBeLessThan(50)
    }
  })

  it('gives the documentation of a module with its parameters and examples', async () => {
    const reply = await catalog.detail('ansible.builtin.copy')
    if (reply.status !== 'ok') throw new Error(JSON.stringify(reply))
    const dest = reply.detail.options.find((option) => option.name === 'dest')
    expect(dest).toMatchObject({ required: true })
    expect(reply.detail.examples).toContain('ansible.builtin.copy')
    expect(reply.detail.returns.length).toBeGreaterThan(0)
  })

  it('keeps the index and uses it again', async () => {
    const again = new ModuleCatalog({
      controller: () => Promise.resolve(controller),
      findTool: (tool) => controller.which(tool),
      env: () => Promise.resolve(env),
      cwd: () => Promise.resolve(undefined),
      cacheFile: join(dir, 'index.json'),
    })
    await again.query({ query: '' })
    const started = Date.now()
    while (again.status.state !== 'ready' && Date.now() - started < 60_000)
      await new Promise((resolve) => setTimeout(resolve, 50))
    expect(again.status).toMatchObject({ state: 'ready', fromCache: true })
  }, 90_000)
})
