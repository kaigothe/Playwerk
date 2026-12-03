import { useEffect } from 'react'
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

  useEffect(() => {
    reset()
    if (!projectPath) return

    void open()
    const cancel = window.playwerk.workspace.watch(
      {},
      {
        onData: () => void refresh(),
        onError: (error) => console.error('The file watch stopped', error),
      },
    )
    return cancel
  }, [projectPath, reset, open, refresh])
}
