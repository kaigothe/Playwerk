import { createContext, useContext } from 'react'
import type { EnvironmentState } from '@renderer/hooks/use-environment'

export interface EnvironmentContextValue {
  state: EnvironmentState
  recheck: () => void
  openInstall: () => void
  openRepair: () => void
}

export const EnvironmentContext = createContext<EnvironmentContextValue | undefined>(undefined)

export function useEnvironmentContext(): EnvironmentContextValue {
  const value = useContext(EnvironmentContext)
  if (!value) throw new Error('useEnvironmentContext needs an EnvironmentProvider')
  return value
}
