import { useEffect, useMemo } from 'react'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useExplorerStore } from '@renderer/stores/explorer-store'
import { useInventoryStore } from '@renderer/stores/inventory-store'
import { useProjectStore } from '@renderer/stores/project-store'
import { useVariablesStore } from '@renderer/stores/variables-store'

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

  // The variables of the first server are read in the background as soon as the inventory is
  // there, so that the area Variablen shows them at once when it is opened (M8-06). Only the
  // project files are read; nothing is asked of a server.
  const hostMap = useInventoryStore((state) =>
    state.result?.status === 'ok' ? state.result.model.hosts : undefined,
  )
  const firstHost = useMemo(() => (hostMap ? Object.keys(hostMap).sort()[0] : undefined), [hostMap])
  useEffect(() => {
    if (!projectPath || !firstHost) return
    const variables = useVariablesStore.getState()
    variables.begin(projectPath)
    if (!useVariablesStore.getState().host) void variables.choose(firstHost)
  }, [projectPath, firstHost])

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
          // The variables follow the files, quietly (the open area keeps its selection and search).
          useVariablesStore.getState().scheduleRefresh()
          // Also the open files: one of them may have changed behind the editor's back.
          void useEditorStore.getState().checkExternal()
        },
        onError: (error) => console.error('The file watch stopped', error),
      },
    )
    return cancel
  }, [projectPath, reset, open, refresh])
}
