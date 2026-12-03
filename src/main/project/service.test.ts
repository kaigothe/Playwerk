import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { SettingsStore } from '../settings/store'
import { ProjectPathError, ProjectService } from './service'

const fixture = resolve(import.meta.dirname, '../../../test/fixtures/projekt-basis')

let dir: string
let file: string
let store: SettingsStore

async function newService(): Promise<ProjectService> {
  store = new SettingsStore(file)
  await store.load()
  return new ProjectService(store)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'playwerk-service-'))
  file = join(dir, 'settings.json')
})

describe('ProjectService', () => {
  it('has no project at the first start', async () => {
    expect(await (await newService()).current()).toBeNull()
  })

  it('opens a folder and remembers it for the next start', async () => {
    const service = await newService()
    const info = await service.openPath(fixture)
    expect(info).toMatchObject({ name: 'projekt-basis', looksLikeAnsible: true })
    expect(await service.current()).toEqual(info)

    // A new app start: a fresh service on the same settings file.
    const restarted = await newService()
    expect(await restarted.current()).toMatchObject({ path: fixture, name: 'projekt-basis' })
  })

  it('refuses paths that are not folders, and relative paths', async () => {
    const service = await newService()
    await expect(service.openPath(join(fixture, 'ansible.cfg'))).rejects.toMatchObject({
      reason: 'not-a-folder',
    })
    await expect(service.openPath(join(dir, 'nope'))).rejects.toBeInstanceOf(ProjectPathError)
    await expect(service.openPath('relative/path')).rejects.toMatchObject({
      reason: 'not-absolute',
    })
    expect(await service.current()).toBeNull()
  })

  it('keeps the open project when a later open fails', async () => {
    const service = await newService()
    await service.openPath(fixture)
    await expect(service.openPath(join(dir, 'nope'))).rejects.toThrow()
    expect(await service.current()).toMatchObject({ path: fixture })
  })

  it('lists recent projects, newest first, without duplicates, at most ten', async () => {
    const service = await newService()
    const folders: string[] = []
    for (let i = 0; i < 12; i++) {
      const folder = join(dir, `p${i}`)
      await mkdir(folder)
      folders.push(folder)
      await service.openPath(folder)
    }
    await service.openPath(folders[5]!)

    const recent = await service.recent()
    expect(recent).toHaveLength(10)
    expect(recent[0]).toMatchObject({ path: folders[5], name: 'p5', exists: true })
    expect(recent.map((entry) => entry.path)).toEqual([
      ...new Set(recent.map((entry) => entry.path)),
    ])
    expect(recent.some((entry) => entry.path === folders[0])).toBe(false)
  })

  it('marks recent projects whose folder is gone', async () => {
    const service = await newService()
    const folder = join(dir, 'temporary')
    await mkdir(folder)
    await service.openPath(folder)
    await rm(folder, { recursive: true })
    expect(await service.recent()).toEqual([{ path: folder, name: 'temporary', exists: false }])
  })

  it('closing keeps the recent list but opens nothing at the next start', async () => {
    const service = await newService()
    await service.openPath(fixture)
    await service.close()
    expect(await service.current()).toBeNull()

    const restarted = await newService()
    expect(await restarted.current()).toBeNull()
    expect(await restarted.recent()).toHaveLength(1)
  })

  it('does not open a last project that has disappeared', async () => {
    const service = await newService()
    const folder = join(dir, 'gone')
    await mkdir(folder)
    await service.openPath(folder)
    await rm(folder, { recursive: true })
    expect(await (await newService()).current()).toBeNull()
  })
})
