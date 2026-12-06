import { useEffect } from 'react'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useProjectStore } from '@renderer/stores/project-store'

/**
 * Keeps the file tree and the Git status of the open project up to date: loads them when a
 * project opens, and again whenever the main process reports that something in the folder
 * (or Git's own state) changed. Used once, by the app shell.
 */
export function useWorkspace(): void {
  const projectPath = useProjectStore((state) => state.project?.path)
  const reset = useExplorerStore((state) => state.reset)
  const open = useExplorerStore((state) => state.open)
  const refresh = useExplorerStore((state) => state.refresh)

  // Leaving the window saves the changed files when auto-save is set to do so.
  useEffect(() => {
    const onBlur = () => useEditorStore.getState().windowBlurred()
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [])

  useEffect(() => {
    reset()
    // Files of the previous project are not open in this one.
    useEditorStore.getState().resetAll()
    if (!projectPath) return

    void open()
    const cancel = window.playwerk.workspace.watch(
      {},
      {
        onData: () => {
          void refresh()
          // Also the open files: one of them may have changed behind the editor's back.
          void useEditorStore.getState().checkExternal()
        },
        onError: (error) => console.error('The file watch stopped', error),
      },
    )
    return cancel
  }, [projectPath, reset, open, refresh])
}
