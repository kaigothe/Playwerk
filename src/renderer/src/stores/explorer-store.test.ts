import { beforeEach, describe, expect, it, vi } from 'vitest'
import { freeCopyName, useExplorerStore } from './explorer-store'

const listing = (dir: string) => ({
  ok: true as const,
  value: { dir, entries: [], truncated: false },
})

describe('explorer store: opening folders', () => {
  beforeEach(() => {
    useExplorerStore.getState().reset()
  })

  it('opens a folder that was never read only after its entries are there', async () => {
    let finish: () => void = () => undefined
    vi.spyOn(window.playwerk.workspace, 'list').mockImplementation(
      ({ dir }) => new Promise((resolve) => (finish = () => resolve(listing(dir)))),
    )
    const opening = useExplorerStore.getState().toggle('empty')
    expect(useExplorerStore.getState().expanded['empty']).toBeUndefined()
    finish()
    await opening
    expect(useExplorerStore.getState().expanded['empty']).toBe(true)
    expect(useExplorerStore.getState().listings['empty']?.entries).toEqual([])
  })

  it('opens a folder that was prefetched at once', async () => {
    const list = vi
      .spyOn(window.playwerk.workspace, 'list')
      .mockImplementation(({ dir }) => Promise.resolve(listing(dir)))
    useExplorerStore.getState().prefetch('roles')
    useExplorerStore.getState().prefetch('roles')
    await vi.waitFor(() => expect(useExplorerStore.getState().listings['roles']).toBeDefined())
    expect(list).toHaveBeenCalledTimes(1)
    void useExplorerStore.getState().toggle('roles')
    expect(useExplorerStore.getState().expanded['roles']).toBe(true)
  })
})

const ok = { ok: true as const, value: undefined }

describe('explorer store: clipboard', () => {
  beforeEach(() => {
    useExplorerStore.getState().reset()
    vi.spyOn(window.playwerk.workspace, 'list').mockImplementation(({ dir }) =>
      Promise.resolve({
        ok: true as const,
        value: {
          dir,
          truncated: false,
          entries: ['site.yml', 'site copy.yml'].map((name) => ({
            path: dir === '' ? name : `${dir}/${name}`,
            name,
            isDirectory: false,
            isSymlink: false,
            kind: 'file' as const,
          })),
        },
      }),
    )
  })

  it('finds a free name for a copy, with the extension kept', () => {
    expect(freeCopyName('a.yml', new Set())).toBe('a.yml')
    expect(freeCopyName('a.yml', new Set(['a.yml']))).toBe('a copy.yml')
    expect(freeCopyName('a.yml', new Set(['a.yml', 'a copy.yml']))).toBe('a copy 2.yml')
    expect(freeCopyName('Makefile', new Set(['Makefile']))).toBe('Makefile copy')
    expect(freeCopyName('.env', new Set(['.env']))).toBe('.env copy')
  })

  it('copies into a folder under a free name, keeps the clipboard and selects the copy', async () => {
    const copy = vi.spyOn(window.playwerk.workspace, 'copy').mockResolvedValue(ok)
    useExplorerStore.getState().setClipboard('site.yml', 'copy')
    expect(await useExplorerStore.getState().paste('')).toBe(true)
    expect(copy).toHaveBeenCalledWith({ from: 'site.yml', to: 'site copy 2.yml' })
    expect(useExplorerStore.getState().clipboard).toEqual({ path: 'site.yml', mode: 'copy' })
    expect(useExplorerStore.getState().selected).toBe('site copy 2.yml')
  })

  it('moves a cut entry into another folder, once, and clears the clipboard', async () => {
    const rename = vi.spyOn(window.playwerk.workspace, 'rename').mockResolvedValue(ok)
    useExplorerStore.getState().setClipboard('site.yml', 'cut')
    expect(await useExplorerStore.getState().paste('docs')).toBe(true)
    expect(rename).toHaveBeenCalledWith({ from: 'site.yml', to: 'docs/site.yml' })
    expect(useExplorerStore.getState().clipboard).toBeUndefined()
    expect(useExplorerStore.getState().expanded['docs']).toBe(true)
  })

  it('does nothing when a cut entry is pasted into the folder it is in', async () => {
    const rename = vi.spyOn(window.playwerk.workspace, 'rename').mockResolvedValue(ok)
    useExplorerStore.getState().setClipboard('docs/a.yml', 'cut')
    expect(await useExplorerStore.getState().paste('docs')).toBe(true)
    expect(rename).not.toHaveBeenCalled()
    expect(useExplorerStore.getState().clipboard).toBeUndefined()
  })

  it('does not paste a folder into itself, and has nothing to paste without a clipboard', async () => {
    const copy = vi.spyOn(window.playwerk.workspace, 'copy').mockResolvedValue(ok)
    expect(await useExplorerStore.getState().paste('docs')).toBe(false)
    useExplorerStore.getState().setClipboard('docs', 'copy')
    expect(await useExplorerStore.getState().paste('docs/sub')).toBe(false)
    expect(useExplorerStore.getState().error).toBe('invalid-input')
    expect(copy).not.toHaveBeenCalled()
  })

  it('opens the folder of a new role and selects the role', async () => {
    vi.spyOn(window.playwerk.workspace, 'createRole').mockResolvedValue(ok)
    expect(await useExplorerStore.getState().createRole('roles', 'web')).toBe(true)
    expect(useExplorerStore.getState().expanded['roles']).toBe(true)
    expect(useExplorerStore.getState().selected).toBe('roles/web')
  })
})
