import { useEffect } from 'react'
import { useTerminalStore } from '@renderer/stores/terminal-store'

/** Follows which servers have an open SSH connection (the status bar and the terminal area show it). */
export function useConnections(): void {
  useEffect(() => {
    return window.playwerk.terminal.connections(undefined, {
      onData: (hosts) => useTerminalStore.setState({ connected: hosts }),
      onError: (error) => console.error('The connections stream stopped', error),
    })
  }, [])
}
