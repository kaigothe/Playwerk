import { create } from 'zustand'
import type { RunDifference, RunFilter, RunHistoryList, RunRecord } from '@shared/history'
import { compareRuns } from '@shared/history-compare'
import type { RunEvent } from '@shared/run'
import { unwrap } from '@renderer/lib/ipc'
import { applyRunEvent, initialRun, type RunState } from './run-model'

/** A stored run, rebuilt the way the live view builds it. */
export interface OpenedRun {
  record: RunRecord
  state: RunState
  events: RunEvent[]
}

export interface Comparison {
  a: RunRecord
  b: RunRecord
  differences: RunDifference[]
}

interface HistoryState {
  list: RunHistoryList | undefined
  filter: RunFilter
  loading: boolean
  failed: boolean
  opened: OpenedRun | undefined
  /** Up to two runs ticked for a comparison. */
  ticked: number[]
  comparison: Comparison | undefined

  load: () => Promise<void>
  setFilter: (filter: RunFilter) => Promise<void>
  open: (id: number) => Promise<void>
  close: () => void
  tick: (id: number) => void
  compare: () => Promise<void>
  closeComparison: () => void
  remove: (id: number) => Promise<void>
  reset: () => void
}

export function rebuild(record: RunRecord, options: RunState['options'], events: RunEvent[]) {
  let state = initialRun(options)
  for (const event of events) state = applyRunEvent(state, event)
  // A run that was cut off has no end event; it is shown as what it was, not as still running.
  if (state.phase === 'running')
    state = {
      ...state,
      phase: 'finished',
      finished: { exitCode: null, aborted: true, timedOut: false, durationMs: 0 },
    }
  return { record, state, events }
}

let serial = 0

export const useHistoryStore = create<HistoryState>()((set, get) => ({
  list: undefined,
  filter: {},
  loading: false,
  failed: false,
  opened: undefined,
  ticked: [],
  comparison: undefined,

  async load() {
    const mine = ++serial
    set({ loading: true, failed: false })
    try {
      const list = await unwrap(window.playwerk.history.list(get().filter))
      if (mine !== serial) return
      set((state) => ({
        list,
        loading: false,
        ticked: state.ticked.filter((id) => list.runs.some((run) => run.id === id)),
      }))
    } catch {
      if (mine === serial) set({ loading: false, failed: true })
    }
  },

  async setFilter(filter) {
    set({ filter })
    await get().load()
  },

  async open(id) {
    try {
      const detail = await unwrap(window.playwerk.history.detail({ id }))
      if (detail.status !== 'ok') {
        await get().load()
        return
      }
      set({ opened: rebuild(detail.record, detail.options, detail.events), comparison: undefined })
    } catch {
      set({ failed: true })
    }
  },

  close: () => set({ opened: undefined }),

  tick(id) {
    const ticked = get().ticked
    if (ticked.includes(id)) set({ ticked: ticked.filter((other) => other !== id) })
    // A third tick replaces the oldest one: two are compared at a time.
    else set({ ticked: [...ticked, id].slice(-2) })
  },

  async compare() {
    const [first, second] = get().ticked
    const runs = get().list?.runs ?? []
    const a = runs.find((run) => run.id === first)
    const b = runs.find((run) => run.id === second)
    if (!a || !b) return
    try {
      const [x, y] = await Promise.all([
        unwrap(window.playwerk.history.detail({ id: a.id })),
        unwrap(window.playwerk.history.detail({ id: b.id })),
      ])
      if (x.status !== 'ok' || y.status !== 'ok') return
      // The older run is on the left.
      const [older, newer] = a.started <= b.started ? [a, b] : [b, a]
      const [olderEvents, newerEvents] =
        a.started <= b.started ? [x.events, y.events] : [y.events, x.events]
      set({
        comparison: { a: older, b: newer, differences: compareRuns(olderEvents, newerEvents) },
        opened: undefined,
      })
    } catch {
      set({ failed: true })
    }
  },

  closeComparison: () => set({ comparison: undefined }),

  async remove(id) {
    try {
      await unwrap(window.playwerk.history.remove({ id }))
    } catch {
      set({ failed: true })
      return
    }
    if (get().opened?.record.id === id) set({ opened: undefined })
    await get().load()
  },

  reset: () =>
    set({
      list: undefined,
      filter: {},
      opened: undefined,
      ticked: [],
      comparison: undefined,
      failed: false,
    }),
}))
