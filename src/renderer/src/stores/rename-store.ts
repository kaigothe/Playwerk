import { create } from 'zustand'
import { symbolAt } from '@shared/refactor/symbol'
import type { RenameKind, RenameReply } from '@shared/refactor/types'
import type { IpcErrorCode } from '@shared/ipc/contract'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import { useEditorStore } from './editor-store'

type Phase = 'edit' | 'planning' | 'preview' | 'applying' | 'done' | 'undone'

interface RenameState {
  /** The name being renamed, where it was asked for; undefined while the dialog is closed. */
  draft: { kind: RenameKind; from: string; path: string } | undefined
  to: string
  phase: Phase
  plan: RenameReply | undefined
  /** Ids of the places the user took out. */
  excluded: Set<string>
  /** Go on although the new name is taken. */
  mergeConfirmed: boolean
  error: IpcErrorCode | undefined
  /** The renaming that was done, to take back. */
  done: { id: string; files: number; places: number } | undefined

  /** Opens the dialog for what is under the cursor; with an empty name when there is nothing the code knows. */
  openAt: (text: string, line: number, column: number, path: string) => void
  setFrom: (from: string) => void
  setTo: (to: string) => void
  setKind: (kind: RenameKind) => void
  preview: () => Promise<void>
  toggle: (id: string) => void
  toggleFile: (path: string, on: boolean) => void
  toggleMerge: () => void
  apply: () => Promise<void>
  undo: () => Promise<void>
  close: () => void
}

const initial = {
  draft: undefined,
  to: '',
  phase: 'edit' as Phase,
  plan: undefined,
  excluded: new Set<string>(),
  mergeConfirmed: false,
  error: undefined,
  done: undefined,
}

const codeOf = (error: unknown): IpcErrorCode => {
  if (error instanceof IpcCallError) return error.code
  console.error('Renaming failed', error)
  return 'internal'
}

/** The open files with unsaved changes among the given paths. */
export function unsavedAmong(paths: Iterable<string>): string[] {
  const wanted = new Set(paths)
  return useEditorStore
    .getState()
    .tabs.filter((tab) => tab.dirty && wanted.has(tab.path))
    .map((tab) => tab.path)
}

export const useRenameStore = create<RenameState>()((set, get) => ({
  ...initial,

  openAt(text, line, column, path) {
    const symbol = symbolAt(text, line, column, path)
    set({
      ...initial,
      excluded: new Set(),
      draft: { kind: symbol?.kind ?? 'variable', from: symbol?.name ?? '', path },
      to: symbol?.name ?? '',
    })
  },

  setFrom: (from) =>
    set((state) => ({
      draft: state.draft && { ...state.draft, from },
      phase: 'edit',
      plan: undefined,
      error: undefined,
    })),

  setTo: (to) => set({ to, phase: 'edit', plan: undefined, error: undefined }),
  setKind: (kind) =>
    set((state) => ({
      draft: state.draft && { ...state.draft, kind },
      phase: 'edit',
      plan: undefined,
    })),

  async preview() {
    const { draft, to } = get()
    if (!draft || draft.from === '') return
    set({
      phase: 'planning',
      error: undefined,
      plan: undefined,
      excluded: new Set(),
      mergeConfirmed: false,
    })
    try {
      const plan = await unwrap(
        window.playwerk.refactor.plan({ kind: draft.kind, from: draft.from, to: to.trim() }),
      )
      set({ plan, phase: 'preview' })
    } catch (error) {
      set({ phase: 'edit', error: codeOf(error) })
    }
  },

  toggle: (id) =>
    set((state) => {
      const excluded = new Set(state.excluded)
      if (!excluded.delete(id)) excluded.add(id)
      return { excluded }
    }),
  toggleFile: (path, on) =>
    set((state) => {
      const excluded = new Set(state.excluded)
      for (const hit of state.plan?.hits ?? []) {
        if (hit.path !== path) continue
        if (on) excluded.delete(hit.id)
        else excluded.add(hit.id)
      }
      return { excluded }
    }),
  toggleMerge: () => set((state) => ({ mergeConfirmed: !state.mergeConfirmed })),

  async apply() {
    const { plan, excluded } = get()
    if (!plan) return
    set({ phase: 'applying', error: undefined })
    try {
      const done = await unwrap(
        window.playwerk.refactor.apply({ id: plan.id, exclude: [...excluded] }),
      )
      set({ done, phase: 'done' })
      void useEditorStore.getState().checkExternal()
    } catch (error) {
      set({ phase: 'preview', error: codeOf(error) })
    }
  },

  async undo() {
    const { done } = get()
    if (!done) return
    set({ error: undefined })
    try {
      await unwrap(window.playwerk.refactor.undo({ id: done.id }))
      set({ phase: 'undone' })
      void useEditorStore.getState().checkExternal()
    } catch (error) {
      set({ error: codeOf(error) })
    }
  },

  close: () => set({ ...initial, excluded: new Set() }),
}))
