import type { Finding } from '@shared/check'
import { useCheckStore, allFindings } from '@renderer/stores/check-store'
import { useEditorStore } from '@renderer/stores/editor-store'
import { getRuntime } from './runtime'

const OWNER = 'playwerk-check'

/** Shows the findings of the checks for one open file as squiggles in its text. */
export async function applyCheckMarkers(path: string): Promise<void> {
  const tab = useEditorStore.getState().tabs.find((candidate) => candidate.path === path)
  if (!tab) return
  try {
    const { monaco, models } = await getRuntime()
    const model = models.getModel(tab.id)
    if (!model) return
    const own: Finding[] = allFindings(useCheckStore.getState()).filter(
      (finding) => finding.path === path,
    )
    monaco.editor.setModelMarkers(
      model,
      OWNER,
      own.map((finding) => {
        const lineLength = model.getLineMaxColumn(Math.min(finding.line, model.getLineCount()))
        return {
          severity:
            finding.severity === 'error'
              ? monaco.MarkerSeverity.Error
              : finding.severity === 'warning'
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Info,
          message: finding.message,
          source: finding.source === 'lint' ? 'ansible-lint' : 'ansible-playbook',
          ...(finding.rule && { code: finding.rule }),
          startLineNumber: Math.min(finding.line, model.getLineCount()),
          startColumn: finding.column ?? 1,
          endLineNumber: Math.min(finding.line, model.getLineCount()),
          endColumn: Math.max(lineLength, (finding.column ?? 1) + 1),
        }
      }),
    )
  } catch (error) {
    console.warn('Could not show the findings of', path, error)
  }
}

/** Keeps the markers of the open files in step with the results of the checks, and shows them in files opened later. */
export function connectCheckMarkers(): () => void {
  const refresh = () => {
    const paths = new Set([
      ...allFindings(useCheckStore.getState()).map((finding) => finding.path),
      ...useEditorStore.getState().tabs.map((tab) => tab.path),
    ])
    for (const path of paths) void applyCheckMarkers(path)
  }
  const stopChecks = useCheckStore.subscribe((state, previous) => {
    if (state.findings !== previous.findings) refresh()
  })
  const stopTabs = useEditorStore.subscribe((state, previous) => {
    // A file that was loaded just now gets the markers it should have.
    for (const tab of state.tabs) {
      const before = previous.tabs.find((candidate) => candidate.id === tab.id)
      if (tab.status === 'text' && before?.status !== 'text') void applyCheckMarkers(tab.path)
    }
  })
  return () => {
    stopChecks()
    stopTabs()
  }
}
