import { create } from 'zustand'
import type { IpcErrorCode } from '@shared/ipc/contract'
import type { ProjectInfo, RecentProject } from '@shared/project'
import i18n from '@renderer/i18n'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import { useEditorStore } from './editor-store'

interface ProjectState {
  /** The open project; the main process is the source of truth. */
  project: ProjectInfo | null
  /** Takes over the project as the main process reports it (after its settings changed). */
  setProject: (project: ProjectInfo) => void
  recent: RecentProject[]
  /** False until the first answer from the main process. */
  loaded: boolean
  /** Why the last open failed, as an error code the UI translates. */
  error: IpcErrorCode | undefined
  load: () => Promise<void>
  openWithDialog: () => Promise<void>
  openPath: (path: string) => Promise<void>
  /** Creates a project with a first role and opens it; returns the error code on failure. */
  create: (input: {
    parent: string
    name: string
    role: string
  }) => Promise<IpcErrorCode | undefined>
  close: () => Promise<void>
  clearError: () => void
}

/**
 * Opening another project, or closing this one, drops the open files. With unsaved changes that
 * needs a yes first; returns whether to go on.
 */
function mayLeaveProject(): boolean {
  return !useEditorStore.getState().hasUnsaved() || window.confirm(i18n.t('editor.discardConfirm'))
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
    setProject: (project) => set({ project }),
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
      if (!mayLeaveProject()) return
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
      if (!mayLeaveProject()) return
      try {
        set({ project: await unwrap(window.playwerk.project.openPath({ path })), error: undefined })
      } catch (error) {
        set({ error: codeOf(error) })
      }
      await refreshRecent()
    },

    async create(input) {
      if (!mayLeaveProject()) return 'cancelled'
      try {
        set({ project: await unwrap(window.playwerk.project.create(input)), error: undefined })
      } catch (error) {
        return codeOf(error)
      } finally {
        await refreshRecent()
      }
      return undefined
    },

    async close() {
      if (!mayLeaveProject()) return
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
