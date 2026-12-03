import { create } from 'zustand'
import type { IpcErrorCode } from '@shared/ipc/contract'
import type { ProjectInfo, RecentProject } from '@shared/project'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'

interface ProjectState {
  /** The open project; the main process is the source of truth. */
  project: ProjectInfo | null
  recent: RecentProject[]
  /** False until the first answer from the main process. */
  loaded: boolean
  /** Why the last open failed, as an error code the UI translates. */
  error: IpcErrorCode | undefined
  load: () => Promise<void>
  openWithDialog: () => Promise<void>
  openPath: (path: string) => Promise<void>
  close: () => Promise<void>
  clearError: () => void
}

function codeOf(error: unknown): IpcErrorCode {
  if (error instanceof IpcCallError) return error.code
  console.error('Project call failed', error)
  return 'internal'
}

export const useProjectStore = create<ProjectState>()((set, get) => {
  const refreshRecent = async () => {
    try {
      set({ recent: await unwrap(window.playwerk.project.recent()) })
    } catch (error) {
      console.error('Could not read the recent projects', error)
    }
  }

  return {
    project: null,
    recent: [],
    loaded: false,
    error: undefined,

    async load() {
      try {
        const project = await unwrap(window.playwerk.project.current())
        set({ project, loaded: true, error: undefined })
      } catch (error) {
        set({ loaded: true, error: codeOf(error) })
      }
      await refreshRecent()
    },

    async openWithDialog() {
      try {
        const project = await unwrap(window.playwerk.project.open())
        // Cancelling the dialog is not an error and changes nothing.
        if (project) set({ project, error: undefined })
      } catch (error) {
        set({ error: codeOf(error) })
      }
      await refreshRecent()
    },

    async openPath(path) {
      try {
        set({ project: await unwrap(window.playwerk.project.openPath({ path })), error: undefined })
      } catch (error) {
        set({ error: codeOf(error) })
      }
      await refreshRecent()
    },

    async close() {
      try {
        await unwrap(window.playwerk.project.close())
        set({ project: null, error: undefined })
      } catch (error) {
        set({ error: codeOf(error) })
      }
      await get().load()
    },

    clearError: () => set({ error: undefined }),
  }
})
