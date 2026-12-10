import { useEditorStore } from '@renderer/stores/editor-store'
import { useVaultStore } from '@renderer/stores/vault-store'
import i18n from '@renderer/i18n'
import type { MonacoApi } from './monaco'
import { findInlineVaultValues } from '@shared/vault-values'

const SHOW_COMMAND = 'playwerk.vault.showValue'

/**
 * "Show value" above each inline `!vault` value in YAML. The text is decrypted by the main
 * process only when asked for, and shown in a dialog, not written into the file.
 */
export function registerVaultLenses(monaco: MonacoApi): void {
  monaco.editor.registerCommand(SHOW_COMMAND, (_accessor, ciphertext: unknown) => {
    if (typeof ciphertext === 'string') void useVaultStore.getState().showValue(ciphertext)
  })

  monaco.languages.registerCodeLensProvider('yaml', {
    provideCodeLenses(model) {
      const id = model.uri.path.replace(/^\//, '')
      // Only files of the project; the lens is no use in a tab that is not open.
      if (!useEditorStore.getState().tabs.some((tab) => tab.id === id))
        return { lenses: [], dispose() {} }
      const lenses = findInlineVaultValues(model.getValue()).map((value) => ({
        range: {
          startLineNumber: value.line,
          startColumn: 1,
          endLineNumber: value.line,
          endColumn: 1,
        },
        command: {
          id: SHOW_COMMAND,
          title: i18n.t('vault.value.show'),
          arguments: [value.ciphertext],
        },
      }))
      return { lenses, dispose() {} }
    },
  })
}
