import { useCallback, useEffect, useState } from 'react'
import type { EnvironmentReport } from '@shared/bridge/environment'
import { unwrap } from '@renderer/lib/ipc'

export type EnvironmentState =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; report: EnvironmentReport }

/** Checks the Ansible installation; `recheck` looks again (after the user installed something). */
export function useEnvironment(): { state: EnvironmentState; recheck: () => void } {
  const [state, setState] = useState<EnvironmentState>({ status: 'loading' })
  const [round, setRound] = useState(0)

  useEffect(() => {
    let active = true
    unwrap(window.playwerk.environment.detect()).then(
      (report) => {
        if (active) setState({ status: 'ready', report })
      },
      (error: unknown) => {
        console.error('Could not check the environment', error)
        if (active) setState({ status: 'error' })
      },
    )
    return () => {
      active = false
    }
  }, [round])

  const recheck = useCallback(() => {
    setState({ status: 'loading' })
    setRound((value) => value + 1)
  }, [])
  return { state, recheck }
}
