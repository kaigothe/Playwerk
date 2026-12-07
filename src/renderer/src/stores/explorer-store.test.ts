import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  canDropInto,
  chosenPaths,
  freeCopyName,
  topLevel,
  useExplorerStore,
} from './explorer-store'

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
    useExplorerStore.getState().setClipboard(['site.yml'], 'copy')
    expect(await useExplorerStore.getState().paste('')).toBe(true)
    expect(copy).toHaveBeenCalledWith({ from: 'site.yml', to: 'site copy 2.yml' })
    expect(useExplorerStore.getState().clipboard).toEqual({
      paths: ['site.yml'],
      mode: 'copy',
    })
    expect(useExplorerStore.getState().selected).toBe('site copy 2.yml')
  })

  it('moves a cut entry into another folder, once, and clears the clipboard', async () => {
    const rename = vi.spyOn(window.playwerk.workspace, 'rename').mockResolvedValue(ok)
    useExplorerStore.getState().setClipboard(['site.yml'], 'cut')
    expect(await useExplorerStore.getState().paste('docs')).toBe(true)
    expect(rename).toHaveBeenCalledWith({ from: 'site.yml', to: 'docs/site.yml' })
    expect(useExplorerStore.getState().clipboard).toBeUndefined()
    expect(useExplorerStore.getState().expanded['docs']).toBe(true)
  })

  it('does nothing when a cut entry is pasted into the folder it is in', async () => {
    const rename = vi.spyOn(window.playwerk.workspace, 'rename').mockResolvedValue(ok)
    useExplorerStore.getState().setClipboard(['docs/a.yml'], 'cut')
    expect(await useExplorerStore.getState().paste('docs')).toBe(true)
    expect(rename).not.toHaveBeenCalled()
    expect(useExplorerStore.getState().clipboard).toBeUndefined()
  })

  it('does not paste a folder into itself, and has nothing to paste without a clipboard', async () => {
    const copy = vi.spyOn(window.playwerk.workspace, 'copy').mockResolvedValue(ok)
    expect(await useExplorerStore.getState().paste('docs')).toBe(false)
    useExplorerStore.getState().setClipboard(['docs'], 'copy')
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

describe('explorer store: several entries', () => {
  const entry = (path: string, isDirectory = false) => ({
    path,
    name: path.split('/').pop()!,
    isDirectory,
    isSymlink: false,
    kind: isDirectory ? ('directory' as const) : ('file' as const),
  })
  beforeEach(() => {
    useExplorerStore.getState().reset()
    useExplorerStore.setState({
      listings: {
        '': {
          dir: '',
          truncated: false,
          entries: [entry('docs', true), entry('roles', true), entry('a.yml'), entry('b.yml')],
        },
        docs: { dir: 'docs', truncated: false, entries: [entry('docs/x.yml')] },
      },
      expanded: { docs: true },
    })
  })

  it('chooses a range from the anchor with Shift, in the order the tree shows', () => {
    const { select } = useExplorerStore.getState()
    select('roles')
    select('b.yml', 'range')
    expect(useExplorerStore.getState().selection).toEqual(['roles', 'a.yml', 'b.yml'])
    // The anchor stays: another Shift choice starts from the same entry.
    select('docs/x.yml', 'range')
    expect(useExplorerStore.getState().selection).toEqual(['docs/x.yml', 'roles'])
    expect(useExplorerStore.getState().selected).toBe('docs/x.yml')
  })

  it('adds and removes single entries with Cmd or Ctrl', () => {
    const { select } = useExplorerStore.getState()
    select('a.yml')
    select('b.yml', 'toggle')
    expect(chosenPaths(useExplorerStore.getState())).toEqual(['a.yml', 'b.yml'])
    select('a.yml', 'toggle')
    expect(chosenPaths(useExplorerStore.getState())).toEqual(['b.yml'])
    select('b.yml', 'toggle')
    expect(chosenPaths(useExplorerStore.getState())).toEqual([])
  })

  it('works with a selection that only set `selected`', () => {
    expect(chosenPaths({ selected: 'a.yml', selection: [] })).toEqual(['a.yml'])
    expect(chosenPaths({ selected: undefined, selection: ['a.yml'] })).toEqual([])
  })

  it('leaves out what lies in a chosen folder, and says what can be dropped where', () => {
    expect(topLevel(['docs', 'docs/x.yml', 'a.yml', 'a.yml'])).toEqual(['docs', 'a.yml'])
    expect(canDropInto(['docs'], 'docs', 'move')).toBe(false)
    expect(canDropInto(['docs'], 'docs/sub', 'copy')).toBe(false)
    expect(canDropInto(['docs/x.yml'], 'docs', 'move')).toBe(false) // already there
    expect(canDropInto(['docs/x.yml'], 'docs', 'copy')).toBe(true)
    expect(canDropInto(['a.yml', 'docs/x.yml'], 'roles', 'move')).toBe(true)
    expect(canDropInto([], 'roles', 'move')).toBe(false)
  })

  it('moves all dropped entries into the folder, tells the tabs, and chooses what was moved', async () => {
    const rename = vi.spyOn(window.playwerk.workspace, 'rename').mockResolvedValue(ok)
    vi.spyOn(window.playwerk.workspace, 'list').mockImplementation(({ dir }) =>
      Promise.resolve({ ok: true as const, value: { dir, entries: [], truncated: false } }),
    )
    expect(await useExplorerStore.getState().transfer(['a.yml', 'b.yml'], 'roles', 'move')).toBe(
      true,
    )
    expect(rename.mock.calls.map(([call]) => call)).toEqual([
      { from: 'a.yml', to: 'roles/a.yml' },
      { from: 'b.yml', to: 'roles/b.yml' },
    ])
    expect(useExplorerStore.getState().selection).toEqual(['roles/a.yml', 'roles/b.yml'])
    expect(useExplorerStore.getState().expanded['roles']).toBe(true)
  })

  it('copies dropped entries under free names, and keeps going when one fails', async () => {
    vi.spyOn(window.playwerk.workspace, 'list').mockImplementation(({ dir }) =>
      Promise.resolve({
        ok: true as const,
        value: { dir, truncated: false, entries: [entry(`${dir}/a.yml`)] },
      }),
    )
    const copy = vi
      .spyOn(window.playwerk.workspace, 'copy')
      .mockResolvedValueOnce({ ok: false, error: { code: 'exists', message: 'x' } })
      .mockResolvedValue(ok)
    expect(await useExplorerStore.getState().transfer(['a.yml', 'b.yml'], 'roles', 'copy')).toBe(
      false,
    )
    expect(copy).toHaveBeenCalledTimes(2)
    expect(copy.mock.calls[0]![0]).toEqual({ from: 'a.yml', to: 'roles/a copy.yml' })
    expect(useExplorerStore.getState().error).toBe('exists')
    expect(useExplorerStore.getState().selection).toEqual(['roles/b.yml'])
  })

  it('does not move a folder into itself, and says so', async () => {
    const rename = vi.spyOn(window.playwerk.workspace, 'rename').mockResolvedValue(ok)
    expect(await useExplorerStore.getState().transfer(['docs'], 'docs/sub', 'move')).toBe(false)
    expect(rename).not.toHaveBeenCalled()
    expect(useExplorerStore.getState().error).toBe('invalid-input')
  })

  it('opens a closed folder when something is dragged over it for a moment', async () => {
    vi.useFakeTimers()
    vi.spyOn(window.playwerk.workspace, 'list').mockImplementation(({ dir }) =>
      Promise.resolve({ ok: true as const, value: { dir, entries: [], truncated: false } }),
    )
    useExplorerStore.getState().startDrag(['a.yml'])
    useExplorerStore.getState().setDropTarget('roles')
    await vi.advanceTimersByTimeAsync(300)
    expect(useExplorerStore.getState().expanded['roles']).toBeUndefined()
    await vi.advanceTimersByTimeAsync(600)
    expect(useExplorerStore.getState().expanded['roles']).toBe(true)
    // Leaving before it opens cancels it.
    useExplorerStore.getState().setDropTarget('docs')
    useExplorerStore.getState().endDrag()
    vi.useRealTimers()
  })
})
