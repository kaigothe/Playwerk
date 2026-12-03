import { create } from 'zustand'
import type { RunOptions } from '@shared/run'
import { unwrap } from '@renderer/lib/ipc'
import { applyRunEvent, initialRun, runKey, summarizeChanges, type RunState } from './run-model'

/** What the last good check of a run found, to show before the real run. */
export interface LastCheck {
  key: string
  /** The project's files when the check started. */
  fingerprint: string | undefined
  /** Host → names of the tasks that would change something. */
  changed: Record<string, string[]>
  finishedAt: number
}

/** A real run waiting for the user's confirmation, because it reaches protected hosts. */
export interface PendingRun {
  options: RunOptions
  hosts: string[]
  /** Hosts by environment name; `''` for hosts of no environment. */
  byEnvironment: Array<{
    name: string
    color: string | undefined
    protection: 'none' | 'high' | undefined
    hosts: string[]
  }>
  /** Names to type before the run starts (the protected environments). */
  mustType: string[]
  check: LastCheck | undefined
  /** Files changed since the check: it no longer says what the run would do. */
  stale: boolean
}

interface RunStoreState {
  lastCheck: LastCheck | undefined
  pending: PendingRun | undefined
  setPending: (pending: PendingRun | undefined) => void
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
  lastCheck: undefined,
  pending: undefined,
  setPending: (pending) => set({ pending }),
  draftLimit: undefined,
  setDraftLimit: (draftLimit) => set({ draftLimit }),

  begin(project) {
    if (get().forProject === project) return
    cancelStream?.()
    cancelStream = undefined
    set({
      run: undefined,
      forProject: project,
      draftLimit: undefined,
      lastCheck: undefined,
      pending: undefined,
    })
  },

  start(options) {
    if (get().run?.phase === 'running') return
    set({ run: initialRun(options), pending: undefined })
    // A check is remembered with the state of the files it saw.
    const fingerprint =
      options.mode === 'check'
        ? unwrap(window.playwerk.run.fingerprint()).then(
            (found) => found.value,
            () => undefined,
          )
        : undefined
    const apply = (update: (run: RunState) => RunState) =>
      set((state) => (state.run ? { run: update(state.run) } : state))
    cancelStream = window.playwerk.run.start(options, {
      onData: (event) => {
        apply((run) => applyRunEvent(run, event))
        if (event.type === 'finished' && fingerprint && event.exitCode === 0) {
          void fingerprint.then((value) => {
            const run = get().run
            if (!run || run.phase !== 'finished') return
            set({
              lastCheck: {
                key: runKey(options),
                fingerprint: value,
                changed: summarizeChanges(run.plays),
                finishedAt: Date.now(),
              },
            })
          })
        }
      },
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
