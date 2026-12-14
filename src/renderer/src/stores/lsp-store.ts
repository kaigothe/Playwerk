import { create } from 'zustand'
import type { EditorDiagnostic, LspEvent, LspStatus } from '@shared/lsp'

interface LspState {
  status: LspStatus
  /** Diagnostics by project-relative path. */
  diagnostics: Record<string, EditorDiagnostic[]>
  /** When the server last reported for a file (also an empty report), in milliseconds. */
  reportedAt: Record<string, number>
  apply: (event: LspEvent) => void
  reset: () => void
}

const stopped: LspStatus = { state: 'stopped' }

/** What the language server last told: its status, and the findings for each open file. */
export const useLspStore = create<LspState>()((set) => ({
  status: stopped,
  diagnostics: {},
  reportedAt: {},

  apply: (event) =>
    set((state) => {
      if (event.type === 'status') return { status: event.status }
      const { [event.path]: _old, ...others } = state.diagnostics
      return {
        reportedAt: { ...state.reportedAt, [event.path]: Date.now() },
        diagnostics:
          event.diagnostics.length > 0 ? { ...others, [event.path]: event.diagnostics } : others,
      }
    }),

  reset: () => set({ status: stopped, diagnostics: {}, reportedAt: {} }),
}))
