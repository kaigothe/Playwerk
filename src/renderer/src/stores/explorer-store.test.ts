import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useExplorerStore } from './explorer-store'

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
