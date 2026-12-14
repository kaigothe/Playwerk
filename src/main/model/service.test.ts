import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelService } from './service'

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'playwerk-model-'))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), text, 'utf8')
  }
  return root
}

describe('ModelService in the background (M8-06)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('builds the model by itself after the pause, and a question during it waits for the same work', async () => {
    const root = await project({
      'inventory/hosts.yml': 'all:\n  hosts:\n    h1:\n',
      'inventory/group_vars/all.yml': 'a: 1\n',
    })
    const service = new ModelService({
      getRoot: () => Promise.resolve(root),
      inventorySources: () => Promise.resolve(['inventory']),
    })
    service.prewarm(root)
    expect(service.syncCount).toBe(0)
    await vi.advanceTimersByTimeAsync(400)
    // The pause is over; the build has started and, once it is done, the question is answered from it.
    const [first, second] = await Promise.all([service.model(), service.model()])
    expect(first.definitions.map((definition) => definition.name)).toContain('a')
    expect(second.definitions).toEqual(first.definitions)
    // Two files, each read once, although the model was asked for twice at the same time.
    expect(service.filesRead).toBe(2)

    // The same project is warmed only once.
    const before = service.syncCount
    service.prewarm(root)
    await vi.advanceTimersByTimeAsync(1000)
    expect(service.syncCount).toBe(before)
  })

  it('merges a burst of file changes into one follow-up, and picks the new value up', async () => {
    const root = await project({
      'inventory/hosts.yml': 'all:\n  hosts:\n    h1:\n',
      'inventory/group_vars/all.yml': 'a: 1\n',
    })
    const service = new ModelService({
      getRoot: () => Promise.resolve(root),
      inventorySources: () => Promise.resolve(['inventory']),
    })
    await service.model()
    const before = service.syncCount

    await writeFile(join(root, 'inventory/group_vars/all.yml'), 'a: 2\nb: 3\n', 'utf8')
    for (let i = 0; i < 6; i++) {
      service.filesChanged()
      await vi.advanceTimersByTimeAsync(100)
    }
    expect(service.syncCount).toBe(before)
    await vi.advanceTimersByTimeAsync(600)
    expect(service.syncCount).toBe(before + 1)

    const model = await service.model()
    expect(model.definitions.map((definition) => definition.name)).toContain('b')
  })

  it('does not build anything for a change before the model was ever asked for', async () => {
    const service = new ModelService({
      getRoot: () => Promise.resolve(undefined),
      inventorySources: () => Promise.resolve([]),
    })
    service.filesChanged()
    await vi.advanceTimersByTimeAsync(2000)
    expect(service.syncCount).toBe(0)
  })

  it('gives no model of the old project after the project was changed', async () => {
    const a = await project({ 'group_vars/all.yml': 'from_a: 1\n' })
    const b = await project({ 'group_vars/all.yml': 'from_b: 1\n' })
    let root = a
    const service = new ModelService({
      getRoot: () => Promise.resolve(root),
      inventorySources: () => Promise.resolve([]),
    })
    const old = service.model()
    // The project changes while the first build runs.
    root = b
    await old
    const model = await service.model()
    const names = model.definitions.map((definition) => definition.name)
    expect(names).toContain('from_b')
    expect(names).not.toContain('from_a')
  })
})
