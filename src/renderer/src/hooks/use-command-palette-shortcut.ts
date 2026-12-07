import { useEffect } from 'react'
import { usePaletteStore } from '@renderer/commands/palette-store'

/** Cmd+K (macOS) or Ctrl+K opens and closes the palette, wherever the focus is. */
export function useCommandPaletteShortcut(): void {
  useEffect(() => {
    const mac = /Mac/.test(navigator.platform)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || event.altKey || event.shiftKey) return
      if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return
      // In a terminal Ctrl+K belongs to the shell (kill to end of line); Cmd+K is free on a Mac.
      if (!mac && (event.target as HTMLElement | null)?.closest?.('.xterm')) return
      event.preventDefault()
      // Before the editor sees it: Monaco uses Cmd+K to start key sequences.
      event.stopPropagation()
      usePaletteStore.getState().toggle()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}
