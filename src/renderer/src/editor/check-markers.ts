import type { Finding } from '@shared/check'
import { useCheckStore, allFindings } from '@renderer/stores/check-store'
import i18n from '@renderer/i18n'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useSecretsStore } from '@renderer/stores/secrets-store'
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
    const secrets = useSecretsStore.getState().findings.filter((finding) => finding.path === path)
    const toMarker = (
      finding: { line: number; column?: number | undefined },
      severity: number,
      message: string,
      source: string,
      code?: string,
    ) => {
      const line = Math.min(finding.line, model.getLineCount())
      return {
        severity,
        message,
        source,
        ...(code && { code }),
        startLineNumber: line,
        startColumn: finding.column ?? 1,
        endLineNumber: line,
        endColumn: Math.max(model.getLineMaxColumn(line), (finding.column ?? 1) + 1),
      }
    }
    const secretMarkers = secrets.map((finding) =>
      toMarker(
        finding,
        finding.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
        `${i18n.t(`secrets.rule.${finding.rule}`)}. ${i18n.t(`secrets.advice.${finding.rule}`)}`,
        'secrets',
        finding.rule,
      ),
    )
    monaco.editor.setModelMarkers(model, OWNER, [
      ...secretMarkers,
      ...own.map((finding) => {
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
    ])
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
  const stopSecrets = useSecretsStore.subscribe((state, previous) => {
    if (state.findings !== previous.findings) {
      for (const path of new Set(
        [...state.findings, ...previous.findings].map((finding) => finding.path),
      )) {
        void applyCheckMarkers(path)
      }
    }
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
    stopSecrets()
    stopTabs()
  }
}
