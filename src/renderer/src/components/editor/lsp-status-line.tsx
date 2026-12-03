import { useTranslation } from 'react-i18next'
import { Busy } from '@renderer/components/ui/spinner'
import { useLspStore } from '@renderer/stores/lsp-store'

/** In the editor's status line: whether the language server helps right now, and how many findings the file has. */
export function LspStatusLine({ path }: { path: string }) {
  const { t } = useTranslation()
  const status = useLspStore((state) => state.status)
  const diagnostics = useLspStore((state) => state.diagnostics[path])

  const errors = diagnostics?.filter((d) => d.severity === 'error').length ?? 0
  const warnings = diagnostics?.filter((d) => d.severity === 'warning').length ?? 0

  return (
    <>
      <span
        className="ml-auto"
        title={status.reason ? t('editor.lsp.reason', { reason: status.reason }) : undefined}
        data-testid="lsp-status"
        data-state={status.state}
      >
        {status.state === 'starting' || status.state === 'restarting' ? (
          <Busy label={t(`editor.lsp.${status.state}`)} testId="lsp-busy" />
        ) : (
          t(`editor.lsp.${status.state}`)
        )}
      </span>
      {(errors > 0 || warnings > 0) && (
        <span data-testid="editor-problems">{t('editor.problems', { errors, warnings })}</span>
      )}
    </>
  )
}
