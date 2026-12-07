import { create } from 'zustand'
import type { AiModelStatus, AiSelfTest } from '@shared/ai'
import type { IpcResult } from '@shared/ipc/contract'
import { unwrap } from '@renderer/lib/ipc'

interface AiState {
  model: AiModelStatus | undefined
  /** The result of the last self test. */
  test: AiSelfTest | 'running' | undefined
  setModel: (model: AiModelStatus) => void
  /** The first opening of the module explorer: the main process starts the download once, by itself. */
  ensure: () => Promise<void>
  download: () => Promise<void>
  cancel: () => Promise<void>
  remove: () => Promise<void>
  reveal: () => Promise<void>
  runTest: () => Promise<void>
}

const keep = (call: Promise<IpcResult<AiModelStatus>>): Promise<void> =>
  unwrap(call).then(
    (model) => useAiStore.getState().setModel(model),
    () => undefined,
  )

export const useAiStore = create<AiState>()((set) => ({
  model: undefined,
  test: undefined,
  setModel: (model) => set({ model }),
  ensure: () => keep(window.playwerk.ai.ensureModel()),
  download: () => keep(window.playwerk.ai.download()),
  cancel: () => keep(window.playwerk.ai.cancelDownload()),
  remove: () => {
    set({ test: undefined })
    return keep(window.playwerk.ai.removeModel())
  },
  reveal: () => unwrap(window.playwerk.ai.revealModel()).catch(() => undefined),
  async runTest() {
    set({ test: 'running' })
    try {
      set({ test: await unwrap(window.playwerk.ai.selfTest()) })
    } catch {
      set({ test: { status: 'failed', message: 'internal' } })
    }
  },
}))
