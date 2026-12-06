import { useCallback } from 'react'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { useTerminalStore } from '@renderer/stores/terminal-store'
import { useHostEnvironments } from './use-environments'

/** Opens a terminal on a host; a protected (production) host first asks for a confirmation. */
export function useOpenTerminal(): (host: string) => void {
  const environments = useHostEnvironments()
  const source = useInventoryStore((state) => state.source)
  const setSection = useNavigationStore((state) => state.setSection)
  return useCallback(
    (host: string) => {
      setSection('terminal')
      const store = useTerminalStore.getState()
      const src = source || undefined
      if (environments[host]?.environment?.protection === 'high') store.askConfirmation(host, src)
      else store.open(host, src)
    },
    [environments, source, setSection],
  )
}
