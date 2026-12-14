import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultSettings, SettingsStore } from './store'

async function tempFile(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'playwerk-settings-')), 'settings.json')
}

describe('SettingsStore', () => {
  it('gives the defaults when there is no file yet', async () => {
    const store = new SettingsStore(await tempFile())
    expect(await store.load()).toEqual(defaultSettings())
    expect(defaultSettings()).toMatchObject({
      schemaVersion: 1,
      theme: 'dark',
      language: 'de',
      recentProjects: [],
    })
  })

  it('writes the file with a schema version and reads it back', async () => {
    const file = await tempFile()
    const store = new SettingsStore(file)
    await store.load()
    await store.update({ theme: 'light', recentProjects: ['/a', '/b'], lastProject: '/a' })

    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
      schemaVersion: 1,
      theme: 'light',
      lastProject: '/a',
    })
    const again = new SettingsStore(file)
    expect(await again.load()).toMatchObject({ theme: 'light', recentProjects: ['/a', '/b'] })
  })

  it('keeps the width of the file explorer within its limits (M8-01)', async () => {
    const file = await tempFile()
    const store = new SettingsStore(file)
    expect((await store.load()).explorerWidth).toBe(248)
    await store.update({ explorerWidth: 320 })
    expect(await new SettingsStore(file).load()).toMatchObject({ explorerWidth: 320 })

    // Too small, too large or not a whole number: the update is refused, the file stays as it was.
    for (const bad of [100, 179, 2001, 250.5, Number.NaN])
      await expect(store.update({ explorerWidth: bad })).rejects.toThrow()
    expect(store.get().explorerWidth).toBe(320)
  })

  it('reads a settings file written before the registry exists, unchanged (M8-02)', async () => {
    const file = await tempFile()
    const old = {
      schemaVersion: 1,
      theme: 'light',
      language: 'en',
      ansibleBinDir: '/opt/venv/bin',
      trimTrailingWhitespace: false,
      renderDocBlocks: false,
      autoSave: 'afterDelay',
      autoSaveDelayMs: 2500,
      runInTray: false,
      autostart: false,
      monitorAlerts: false,
      monitorLimits: {
        disk: { enabled: true, percent: 80 },
        mem: { enabled: false, percent: 70 },
        cpu: { enabled: true, percent: 95 },
      },
      recordingRetentionDays: 30,
      runHistoryDays: 14,
      aiSearch: false,
      gitAutoFetch: false,
      learnMode: true,
      aiModelOffered: true,
      recentProjects: ['/a', '/b'],
      lastProject: '/a',
      windowBounds: { x: 10, y: 20, width: 1200, height: 800, maximized: true },
    }
    await writeFile(file, JSON.stringify(old), 'utf8')
    const loaded = await new SettingsStore(file).load()
    expect(loaded).toEqual({
      ...old,
      autoSaveWhenNoErrors: false,
      explorerWidth: 248,
      builderPaletteWidth: 256,
      builderPropertiesWidth: 288,
    })
  })

  it('removes an optional value when it is set to undefined', async () => {
    const store = new SettingsStore(await tempFile())
    await store.load()
    await store.update({ lastProject: '/a' })
    await store.update({ lastProject: undefined })
    expect(store.get().lastProject).toBeUndefined()
  })

  it('keeps a file it cannot read as .broken and starts with defaults', async () => {
    const file = await tempFile()
    await writeFile(file, '{ this is not json')
    const store = new SettingsStore(file)
    expect(await store.load()).toEqual(defaultSettings())
    expect(await readFile(`${file}.broken`, 'utf8')).toBe('{ this is not json')
  })

  it('does the same for a file with the wrong shape or a newer version', async () => {
    const file = await tempFile()
    await writeFile(file, JSON.stringify({ schemaVersion: 2, theme: 'neon' }))
    const store = new SettingsStore(file)
    expect(await store.load()).toEqual(defaultSettings())
    expect(JSON.parse(await readFile(`${file}.broken`, 'utf8'))).toMatchObject({ schemaVersion: 2 })
  })

  it('rejects values that are not allowed', async () => {
    const store = new SettingsStore(await tempFile())
    await store.load()
    // @ts-expect-error -- not a theme
    await expect(store.update({ theme: 'neon' })).rejects.toThrow()
    expect(store.get().theme).toBe('dark')
  })

  it('writes several quick updates in order without losing one', async () => {
    const file = await tempFile()
    const store = new SettingsStore(file)
    await store.load()
    await Promise.all([
      store.update({ theme: 'light' }),
      store.update({ language: 'en' }),
      store.update({ recentProjects: ['/x'] }),
    ])
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
      theme: 'light',
      language: 'en',
      recentProjects: ['/x'],
    })
  })

  it('updateSync has the file on disk when it returns', async () => {
    const file = await tempFile()
    const store = new SettingsStore(file)
    await store.load()
    store.updateSync({ windowBounds: { x: 1, y: 2, width: 800, height: 600, maximized: true } })
    expect(JSON.parse(await readFile(file, 'utf8')).windowBounds).toMatchObject({
      width: 800,
      maximized: true,
    })
  })

  it('an earlier slow write never overwrites a later synchronous one', async () => {
    const file = await tempFile()
    const store = new SettingsStore(file)
    await store.load()
    const pending = store.update({ theme: 'light' })
    store.updateSync({ language: 'en' })
    await pending
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
      theme: 'light',
      language: 'en',
    })
  })
})
