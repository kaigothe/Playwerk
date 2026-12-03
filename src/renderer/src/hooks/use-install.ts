import { useCallback, useEffect, useRef, useState } from 'react'
import type { EnvironmentReport } from '@shared/bridge/environment'
import type { InstallEvent, InstallOutcome, InstallPlan } from '@shared/bridge/install'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'

export interface LogLine {
  id: number
  stream: 'stdout' | 'stderr'
  text: string
}

export interface StepProgress {
  index: number
  total: number
  command: string
  privileged: boolean
}

export type InstallState =
  | { phase: 'planning' }
  /** The plan could not be made; `message` is the technical reason, for the details line. */
  | { phase: 'error'; message: string }
  | { phase: 'offer'; plan: InstallPlan }
  | {
      phase: 'installing'
      plan: InstallPlan
      step?: StepProgress
      /** All steps are done and the result is being checked. */
      verifying: boolean
      log: LogLine[]
    }
  | {
      phase: 'finished'
      plan: InstallPlan
      outcome: InstallOutcome
      report?: EnvironmentReport
      log: LogLine[]
    }

/** The log keeps the newest lines only; a pip install can print thousands. */
const MAX_LOG_LINES = 500

/**
 * Drives the install dialog: asks the main process for the plan when `active` turns true,
 * starts the installation on request and follows its events. The plan is re-read each time the
 * dialog opens, so it reflects what is installed now.
 */
export function useInstall(active: boolean, repair = false) {
  const [state, setState] = useState<InstallState>({ phase: 'planning' })
  const [round, setRound] = useState(0)
  const cancelRef = useRef<(() => void) | undefined>(undefined)
  const nextId = useRef(0)

  useEffect(() => {
    if (!active) return
    let current = true
    unwrap(window.playwerk.environment.planInstall({ repair })).then(
      (plan) => {
        if (current) setState({ phase: 'offer', plan })
      },
      (error: unknown) => {
        console.error('Could not plan the installation', error)
        if (current) {
          const code = error instanceof IpcCallError ? `${error.code}: ` : ''
          setState({
            phase: 'error',
            message: `${code}${error instanceof Error ? error.message : String(error)}`,
          })
        }
      },
    )
    return () => {
      current = false
    }
  }, [active, repair, round])

  // Leaving while an installation runs (e.g. the app closes the dialog) stops it.
  useEffect(() => () => cancelRef.current?.(), [])

  const start = useCallback(() => {
    setState((previous) => {
      if (previous.phase !== 'offer' || previous.plan.method === 'manual') return previous
      const { plan } = previous
      const method = plan.method as Exclude<InstallPlan['method'], 'manual'>

      const apply = (
        update: (running: Extract<InstallState, { phase: 'installing' }>) => InstallState,
      ) => setState((now) => (now.phase === 'installing' ? update(now) : now))

      const finish = (outcome: InstallOutcome, report?: EnvironmentReport) =>
        setState((now) =>
          now.phase === 'installing'
            ? { phase: 'finished', plan, outcome, ...(report && { report }), log: now.log }
            : now,
        )

      const onEvent = (event: InstallEvent) => {
        if (event.type === 'step') {
          apply((running) => ({ ...running, step: event }))
        } else if (event.type === 'verifying') {
          apply((running) => ({ ...running, verifying: true }))
        } else if (event.type === 'log') {
          const line: LogLine = { id: nextId.current++, stream: event.stream, text: event.line }
          apply((running) => ({ ...running, log: [...running.log, line].slice(-MAX_LOG_LINES) }))
        } else {
          cancelRef.current = undefined
          finish(event.outcome, event.report)
        }
      }

      cancelRef.current = window.playwerk.environment.install(
        { method },
        {
          onData: onEvent,
          onError: (error) => {
            console.error('Installation failed to run', error)
            cancelRef.current = undefined
            finish('failed')
          },
        },
      )
      return { phase: 'installing', plan, verifying: false, log: [] }
    })
  }, [])

  const cancel = useCallback(() => cancelRef.current?.(), [])

  /** Back to the offer; used after a failure. */
  const retry = useCallback(() => {
    setState({ phase: 'planning' })
    setRound((value) => value + 1)
  }, [])

  return { state, start, cancel, retry }
}
