import { beforeEach, describe, expect, it } from 'vitest'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { goTo } from './use-notification-targets'

beforeEach(() => {
  useNavigationStore.setState({ section: 'project', runTab: 'run' })
})

describe('going to the place of a notification', () => {
  it('opens the drift tab of the run area', () => {
    goTo({ section: 'run', tab: 'drift' })
    expect(useNavigationStore.getState()).toMatchObject({ section: 'run', runTab: 'drift' })
  })

  it('opens the history for a finished run', () => {
    goTo({ section: 'run', tab: 'history' })
    expect(useNavigationStore.getState()).toMatchObject({ section: 'run', runTab: 'history' })
  })

  it('opens the server of a disk warning in the inventory', () => {
    goTo({ section: 'inventory', host: 'web-1' })
    expect(useNavigationStore.getState().section).toBe('inventory')
    expect(useInventoryStore.getState().selection).toEqual({ kind: 'host', name: 'web-1' })
  })
})
