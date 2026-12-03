import { useEffect } from 'react'
import { useEditorStore } from '@renderer/stores/editor-store'

/**
 * With unsaved changes, closing or reloading the window must not lose them quietly: the page
 * says it does not want to unload, and the main process then asks the user (see index.ts).
 */
export function useUnsavedGuard(): void {
  const unsaved = useEditorStore((state) => state.tabs.some((tab) => tab.dirty))

  useEffect(() => {
    if (!unsaved) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [unsaved])
}
