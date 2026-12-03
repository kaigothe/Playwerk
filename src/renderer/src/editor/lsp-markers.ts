import { useEditorStore } from '@renderer/stores/editor-store'
import { useLspStore } from '@renderer/stores/lsp-store'
import { toMarkers } from './lsp-convert'
import { getRuntime } from './runtime'

const OWNER = 'playwerk-lsp'

/** Shows the findings for one file in its model: squiggles in the text and entries in the problem count. */
export async function applyMarkers(path: string): Promise<void> {
  const tab = useEditorStore.getState().tabs.find((candidate) => candidate.path === path)
  if (!tab) return
  try {
    const { monaco, models } = await getRuntime()
    const model = models.getModel(tab.id)
    if (!model) return
    const diagnostics = useLspStore.getState().diagnostics[path] ?? []
    monaco.editor.setModelMarkers(
      model,
      OWNER,
      toMarkers(diagnostics, {
        Error: monaco.MarkerSeverity.Error,
        Warning: monaco.MarkerSeverity.Warning,
        Info: monaco.MarkerSeverity.Info,
        Hint: monaco.MarkerSeverity.Hint,
      }),
    )
  } catch (error) {
    // Markers are a help; a failure to show them must not be an unhandled error in the window.
    console.warn('Could not show the findings of', path, error)
  }
}

/** Keeps the markers of every open file in step with what the language server reports. */
export function connectMarkers(): () => void {
  let previous = useLspStore.getState().diagnostics
  return useLspStore.subscribe((state) => {
    const changed = new Set([...Object.keys(state.diagnostics), ...Object.keys(previous)])
    for (const path of changed) {
      if (state.diagnostics[path] !== previous[path]) void applyMarkers(path)
    }
    previous = state.diagnostics
  })
}
