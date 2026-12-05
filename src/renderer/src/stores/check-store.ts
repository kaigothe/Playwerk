import { create } from 'zustand'
import type { CheckResult, Finding } from '@shared/check'
import { unwrap } from '@renderer/lib/ipc'

export type CheckKind = 'lint' | 'syntax'

interface CheckState {
  /** The findings of the last run of each kind; a new run replaces them. */
  findings: Record<CheckKind, Finding[]>
  /** What the last run of each kind said when it gave no findings but a problem. */
  problem: Record<CheckKind, Exclude<CheckResult, { status: 'ok' }> | 'failed-to-run' | undefined>
  /** The last run of each kind finished (a clean result is a result). */
  ran: Record<CheckKind, boolean>
  running: CheckKind | undefined
  /** What the running check looks at (for a lint: the file, or undefined for the project). */
  runningTarget: string | undefined
  /** What was checked last, for the heading. */
  target: Record<CheckKind, string | undefined>
  /** The project the results belong to. */
  forProject: string | undefined

  begin: (project: string) => void
  lint: (target?: string) => Promise<void>
  syntax: (playbook: string) => Promise<void>
  reset: () => void
}

const initial = {
  findings: { lint: [], syntax: [] },
  problem: { lint: undefined, syntax: undefined },
  ran: { lint: false, syntax: false },
  running: undefined,
  runningTarget: undefined,
  target: { lint: undefined, syntax: undefined },
  forProject: undefined,
} satisfies Partial<CheckState>

export const useCheckStore = create<CheckState>()((set, get) => {
  let pending:
    { kind: CheckKind; target: string | undefined; call: () => Promise<CheckResult> } | undefined
  const run = async (
    kind: CheckKind,
    target: string | undefined,
    call: () => Promise<CheckResult>,
  ) => {
    if (get().running) {
      // Asked for while another check runs (a save during a lint): do it right after, so the
      // answer is not out of date. Only the newest request is kept.
      pending = { kind, target, call }
      return
    }
    set({ running: kind, runningTarget: target })
    try {
      const result = await call()
      set((state) => ({
        running: undefined,
        runningTarget: undefined,
        findings: { ...state.findings, [kind]: result.status === 'ok' ? result.findings : [] },
        problem: { ...state.problem, [kind]: result.status === 'ok' ? undefined : result },
        ran: { ...state.ran, [kind]: true },
        target: { ...state.target, [kind]: target },
      }))
      runPending()
    } catch (error) {
      console.error(`The ${kind} check could not be run`, error)
      set((state) => ({
        running: undefined,
        runningTarget: undefined,
        findings: { ...state.findings, [kind]: [] },
        problem: { ...state.problem, [kind]: 'failed-to-run' },
        ran: { ...state.ran, [kind]: true },
      }))
      runPending()
    }
  }

  const runPending = () => {
    const next = pending
    pending = undefined
    if (next) void run(next.kind, next.target, next.call)
  }

  return {
    ...initial,
    begin(project) {
      if (get().forProject !== project) set({ ...initial, forProject: project })
    },
    lint: (target) =>
      run('lint', target, async () =>
        unwrap(window.playwerk.check.lint({ ...(target && { target }) })),
      ),
    syntax: (playbook) =>
      run('syntax', playbook, async () => unwrap(window.playwerk.check.syntax({ playbook }))),
    reset: () => set({ ...initial }),
  }
})

/** All findings of both kinds, for the markers in the editor. */
export function allFindings(state: Pick<CheckState, 'findings'>): Finding[] {
  return [...state.findings.lint, ...state.findings.syntax]
}
