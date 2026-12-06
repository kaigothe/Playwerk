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
      const protectedHost = environments[host]?.environment?.protection === 'high'
      // Protected servers are recorded unless the user switches it off in the tab.
      const record = protectedHost || store.recordNext
      if (protectedHost) store.askConfirmation(host, src, record)
      else store.open(host, src, record)
    },
    [environments, source, setSection],
  )
}
