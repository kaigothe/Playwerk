import { useEffect } from 'react'
import { connectCheckMarkers } from '@renderer/editor/check-markers'
import { connectMarkers } from '@renderer/editor/lsp-markers'
import { useLspStore } from '@renderer/stores/lsp-store'
import { useProjectStore } from '@renderer/stores/project-store'

/**
 * Follows the language server: its status and the findings for the open files, from the stream
 * the main process keeps. Used once, by the app shell. A new project starts with a clean slate.
 */
export function useLsp(): void {
  const projectPath = useProjectStore((state) => state.project?.path)
  const apply = useLspStore((state) => state.apply)
  const reset = useLspStore((state) => state.reset)

  useEffect(() => {
    reset()
    if (!projectPath) return
    const stopMarkers = connectMarkers()
    const stopCheckMarkers = connectCheckMarkers()
    const cancel = window.playwerk.lsp.events(
      {},
      {
        onData: apply,
        onError: (error) => console.error('The language server stream stopped', error),
      },
    )
    return () => {
      cancel()
      stopMarkers()
      stopCheckMarkers()
    }
  }, [projectPath, apply, reset])
}
