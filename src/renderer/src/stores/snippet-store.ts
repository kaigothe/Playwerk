import { create } from 'zustand'
import {
  fillSnippet,
  placeholdersOf,
  type Snippet,
  type SnippetList,
  type SnippetScope,
} from '@shared/snippet'
import { errorMessageKey, IpcCallError, unwrap } from '@renderer/lib/ipc'
import type { IpcErrorCode } from '@shared/ipc/contract'
import { useProjectStore } from './project-store'

/** A snippet whose placeholders are being asked for. */
interface Asking {
  snippet: Snippet
  resolve: (filled: string | undefined) => void
}

interface SnippetState {
  list: SnippetList | undefined
  load: () => Promise<void>
  /** The text of the "save as snippet" dialog; undefined when it is closed. */
  draft: { body: string } | undefined
  openSave: (body: string) => void
  closeSave: () => void
  save: (request: {
    scope: SnippetScope
    name: string
    description: string
    body: string
  }) => Promise<Snippet | undefined>
  remove: (id: string) => Promise<void>
  error: IpcErrorCode | undefined
  clearError: () => void
  asking: Asking | undefined
  /** The body with the placeholders filled in (asked for when there are any); undefined when cancelled. */
  fill: (snippet: Snippet) => Promise<string | undefined>
  answer: (values: Record<number, string> | undefined) => void
}

export const useSnippetStore = create<SnippetState>()((set, get) => ({
  list: undefined,
  error: undefined,
  clearError: () => set({ error: undefined }),

  async load() {
    try {
      set({ list: await unwrap(window.playwerk.snippets.list()) })
    } catch {
      set({ list: { snippets: [], problems: [] } })
    }
  },

  draft: undefined,
  openSave: (body) => set({ draft: { body }, error: undefined }),
  closeSave: () => set({ draft: undefined, error: undefined }),

  async save(request) {
    try {
      const saved = await unwrap(window.playwerk.snippets.save(request))
      set({ draft: undefined, error: undefined })
      await get().load()
      return saved
    } catch (error) {
      set({ error: error instanceof IpcCallError ? error.code : 'internal' })
      return undefined
    }
  },

  async remove(id) {
    try {
      await unwrap(window.playwerk.snippets.remove({ id }))
    } catch {
      // Gone already: the list below shows how it is.
    }
    await get().load()
  },

  asking: undefined,
  fill(snippet) {
    if (placeholdersOf(snippet.body).length === 0) return Promise.resolve(fillSnippet(snippet.body))
    return new Promise((resolve) => {
      // A question that is still open is answered with "cancelled".
      get().asking?.resolve(undefined)
      set({ asking: { snippet, resolve } })
    })
  },
  answer(values) {
    const asking = get().asking
    if (!asking) return
    set({ asking: undefined })
    asking.resolve(values === undefined ? undefined : fillSnippet(asking.snippet.body, values))
  },
}))

// The snippets follow the open project (the team ones live in it).
let lastProject: string | undefined
useProjectStore.subscribe((state) => {
  const path = state.project?.path
  if (path === lastProject) return
  lastProject = path
  void useSnippetStore.getState().load()
})

export { errorMessageKey }
