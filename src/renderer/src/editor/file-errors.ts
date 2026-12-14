import { allFindings, useCheckStore } from '@renderer/stores/check-store'
import { useLspStore } from '@renderer/stores/lsp-store'
import { useSecretsStore } from '@renderer/stores/secrets-store'

/**
 * Whether a file has an error right now: one the language server reports, one of the checks
 * (ansible-lint, syntax) or a secret that must not be in the file. Warnings and hints do not
 * count. Auto save leaves such a file alone when asked to (M8-03).
 */
export function pathHasErrors(path: string): boolean {
  if ((useLspStore.getState().diagnostics[path] ?? []).some((item) => item.severity === 'error'))
    return true
  if (
    allFindings(useCheckStore.getState()).some(
      (finding) => finding.path === path && finding.severity === 'error',
    )
  )
    return true
  return useSecretsStore
    .getState()
    .findings.some((finding) => finding.path === path && finding.severity === 'error')
}
