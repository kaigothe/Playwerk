import { create } from 'zustand'
import type { RunOptions } from '@shared/run'
import { applyRunEvent, initialRun, type RunState } from './run-model'

interface RunStoreState {
  /** The run being shown: the one in progress, or the last one. */
  run: RunState | undefined
  /** The project the run belongs to. */
  forProject: string | undefined
  /** The limit chosen in the form, before a run starts (for the colour frame). */
  draftLimit: string | undefined
  setDraftLimit: (limit: string | undefined) => void

  begin: (project: string) => void
  start: (options: RunOptions) => void
  /** Stops the run in progress (and everything it started). */
  cancel: () => void
  /** Back to the form. */
  clear: () => void
}

let cancelStream: (() => void) | undefined

export const useRunStore = create<RunStoreState>()((set, get) => ({
  run: undefined,
  forProject: undefined,
  draftLimit: undefined,
  setDraftLimit: (draftLimit) => set({ draftLimit }),

  begin(project) {
    if (get().forProject === project) return
    cancelStream?.()
    cancelStream = undefined
    set({ run: undefined, forProject: project, draftLimit: undefined })
  },

  start(options) {
    if (get().run?.phase === 'running') return
    set({ run: initialRun(options) })
    const apply = (update: (run: RunState) => RunState) =>
      set((state) => (state.run ? { run: update(state.run) } : state))
    cancelStream = window.playwerk.run.start(options, {
      onData: (event) => apply((run) => applyRunEvent(run, event)),
      onEnd: () => {
        // The stream ended without a result (the main process went away): do not stay "running".
        apply((run) =>
          run.phase === 'running'
            ? applyRunEvent(run, {
                type: 'error',
                reason: 'failed',
                message: 'The run ended unexpectedly.',
              })
            : run,
        )
        cancelStream = undefined
      },
      onError: (error) => {
        console.error('The run could not be started', error)
        apply((run) =>
          applyRunEvent(run, {
            type: 'error',
            reason: error.code === 'invalid-input' ? 'invalid' : 'failed',
            message: error.message,
          }),
        )
        cancelStream = undefined
      },
    })
  },

  cancel() {
    const run = get().run
    if (!cancelStream || run?.phase !== 'running') return
    // Cancelling closes the stream, so the end of the run never arrives: it is entered here.
    cancelStream()
    cancelStream = undefined
    set({
      run: applyRunEvent(run, {
        type: 'finished',
        exitCode: null,
        aborted: true,
        timedOut: false,
        durationMs: Date.now() - run.startedAt,
      }),
    })
  },

  clear() {
    if (get().run?.phase === 'running') return
    set({ run: undefined })
  },
}))
