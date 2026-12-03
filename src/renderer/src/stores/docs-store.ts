import { create } from 'zustand'
import { unwrap } from '@renderer/lib/ipc'

export interface VariableDoc {
  markdown: string
  path: string
  line: number
}

interface DocsState {
  /** The documented variables of the project, by name; undefined until they were asked for. */
  variables: Record<string, VariableDoc> | undefined
  /** Loads them if they are not there; the same call is shared while it runs. */
  ensure: () => Promise<Record<string, VariableDoc>>
  /** A file changed: the documentation is read again the next time it is needed. */
  invalidate: () => void
}

let loading: Promise<Record<string, VariableDoc>> | undefined

/** The `#|` documentation of the project's variables, for hovers. */
export const useDocsStore = create<DocsState>()((set, get) => ({
  variables: undefined,

  ensure() {
    const known = get().variables
    if (known) return Promise.resolve(known)
    loading ??= unwrap(window.playwerk.docs.variables())
      .then((variables) => {
        set({ variables })
        return variables
      })
      .catch((error: unknown) => {
        console.warn('Could not read the variable documentation', error)
        return {} as Record<string, VariableDoc>
      })
      .finally(() => {
        loading = undefined
      })
    return loading
  },

  invalidate() {
    loading = undefined
    set({ variables: undefined })
  },
}))
