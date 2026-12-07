import { create } from 'zustand'
import type { IpcErrorCode } from '@shared/ipc/contract'
import type { DiffReply, PlayRef, RenderReply, TemplateContext } from '@shared/template'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'

/** What the last run showed: a rendering, or a difference to the file on the server. */
export type PreviewResult =
  | { kind: 'render'; path: string; host: string; reply: RenderReply }
  | { kind: 'diff'; path: string; host: string; dest: string; reply: DiffReply }

interface TemplateState {
  host: string
  /** The play whose variables are part of the context, as `playbook\nplay`; empty for none. */
  playKey: string
  extraVars: string
  dest: string
  /** Render again when the template is saved. */
  auto: boolean
  contexts: Record<string, TemplateContext>
  running: 'render' | 'diff' | undefined
  result: PreviewResult | undefined
  error: IpcErrorCode | undefined

  setHost: (host: string) => void
  setPlayKey: (playKey: string) => void
  setExtraVars: (extraVars: string) => void
  setDest: (dest: string) => void
  setAuto: (auto: boolean) => void
  /** The plays and the targets for a template; asked once per template. */
  loadContext: (path: string) => Promise<void>
  render: (path: string) => Promise<void>
  diff: (path: string) => Promise<void>
  /** A file was saved: renders again when it is the template that is shown and the user wants that. */
  fileSaved: (path: string, panelOpen: boolean) => void
  reset: () => void
}

const playOf = (playKey: string): PlayRef | undefined => {
  if (playKey === '') return undefined
  const [playbook, play] = playKey.split('\n')
  return playbook && play ? { playbook, play } : undefined
}

let serial = 0

export const useTemplateStore = create<TemplateState>()((set, get) => {
  const request = (path: string) => {
    const { host, playKey, extraVars } = get()
    const play = playOf(playKey)
    return {
      path,
      host,
      ...(play && { play }),
      ...(extraVars.trim() !== '' && { extraVars }),
    }
  }

  return {
    host: '',
    playKey: '',
    extraVars: '',
    dest: '',
    auto: true,
    contexts: {},
    running: undefined,
    result: undefined,
    error: undefined,

    setHost: (host) => set({ host }),
    setPlayKey: (playKey) => set({ playKey }),
    setExtraVars: (extraVars) => set({ extraVars }),
    setDest: (dest) => set({ dest }),
    setAuto: (auto) => set({ auto }),

    async loadContext(path) {
      if (get().contexts[path]) return
      try {
        const context = await unwrap(window.playwerk.template.context({ path }))
        set((state) => ({ contexts: { ...state.contexts, [path]: context } }))
      } catch (error) {
        console.error('Could not read the template context', error)
      }
    },

    async render(path) {
      const mine = ++serial
      const { host } = get()
      if (host === '') return
      set({ running: 'render', error: undefined })
      try {
        const reply = await unwrap(window.playwerk.template.render(request(path)))
        if (mine === serial)
          set({ result: { kind: 'render', path, host, reply }, running: undefined })
      } catch (error) {
        if (mine === serial)
          set({
            running: undefined,
            error: error instanceof IpcCallError ? error.code : 'internal',
          })
      }
    },

    async diff(path) {
      const mine = ++serial
      const { host, dest } = get()
      if (host === '' || dest.trim() === '') return
      set({ running: 'diff', error: undefined })
      try {
        const reply = await unwrap(
          window.playwerk.template.diff({ ...request(path), dest: dest.trim() }),
        )
        if (mine === serial)
          set({
            result: { kind: 'diff', path, host, dest: dest.trim(), reply },
            running: undefined,
          })
      } catch (error) {
        if (mine === serial)
          set({
            running: undefined,
            error: error instanceof IpcCallError ? error.code : 'internal',
          })
      }
    },

    fileSaved(path, panelOpen) {
      const { result, auto, running } = get()
      if (!panelOpen || !auto || running || result?.path !== path) return
      // The same kind of run as the last one, for the saved text.
      void (result.kind === 'diff' ? get().diff(path) : get().render(path))
    },

    reset: () =>
      set({
        contexts: {},
        result: undefined,
        running: undefined,
        error: undefined,
        host: '',
        playKey: '',
      }),
  }
})
