import { create } from 'zustand'
import type { DriftState } from '@shared/drift'
import type { DriftCheck } from '@shared/project'
import { unwrap } from '@renderer/lib/ipc'
import { useProjectStore } from './project-store'

interface DriftStoreState {
  state: DriftState | undefined
  failed: boolean
  /** The last request to start checks was turned down. */
  refused: 'busy' | 'vault-locked' | 'no-checks' | undefined

  load: () => Promise<void>
  /** Starts the checks (all, or one); the state is polled while they run. */
  checkNow: (index?: number) => Promise<void>
  save: (checks: DriftCheck[], intervalMinutes: number) => Promise<void>
  reset: () => void
}

export const useDriftStore = create<DriftStoreState>()((set, get) => ({
  state: undefined,
  failed: false,
  refused: undefined,

  async load() {
    try {
      set({ state: await unwrap(window.playwerk.drift.state()), failed: false })
    } catch {
      set({ failed: true })
    }
  },

  async checkNow(index) {
    try {
      const result = await unwrap(
        window.playwerk.drift.check({ ...(index !== undefined && { index }) }),
      )
      set({ refused: result.status === 'started' ? undefined : result.status })
    } catch {
      set({ failed: true })
    }
    await get().load()
  },

  async save(checks, intervalMinutes) {
    try {
      const project = await unwrap(window.playwerk.project.saveDrift({ checks, intervalMinutes }))
      useProjectStore.getState().setProject(project)
    } catch {
      set({ failed: true })
      return
    }
    await get().load()
  },

  reset: () => set({ state: undefined, failed: false, refused: undefined }),
}))
