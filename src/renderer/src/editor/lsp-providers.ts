import type { editor, languages } from 'monaco-editor'
import { unwrap } from '@renderer/lib/ipc'
import { useEditorStore } from '@renderer/stores/editor-store'
import { flush } from './lsp-sync'
import {
  pathOfProjectUri,
  projectUri,
  toCompletionItem,
  toHover,
  type CompletionKinds,
} from './lsp-convert'
import type { MonacoApi } from './monaco'

/** The project path of the file a Monaco model shows; models are named after their tab. */
export function pathOfModel(model: editor.ITextModel): string | undefined {
  const id = model.uri.path.replace(/^\//, '')
  const tab = useEditorStore.getState().tabs.find((tab) => tab.id === id)
  // Decrypted text is not for the language server.
  return tab?.vaultId === undefined ? tab?.path : undefined
}

/**
 * Hover, completion and "go to definition" for YAML files, answered by the language server (and
 * by ansible-doc where it has nothing). Registered once, when Monaco is loaded.
 */
export function registerLspProviders(monaco: MonacoApi): void {
  const kinds: CompletionKinds = {
    Module: monaco.languages.CompletionItemKind.Module,
    Property: monaco.languages.CompletionItemKind.Property,
    Keyword: monaco.languages.CompletionItemKind.Keyword,
    Variable: monaco.languages.CompletionItemKind.Variable,
    Value: monaco.languages.CompletionItemKind.Value,
    Snippet: monaco.languages.CompletionItemKind.Snippet,
    Text: monaco.languages.CompletionItemKind.Text,
  }

  monaco.languages.registerHoverProvider('yaml', {
    async provideHover(model, position) {
      const path = pathOfModel(model)
      if (!path) return null
      flush(path) // the server answers for the text as it is now
      try {
        const result = await unwrap(
          window.playwerk.lsp.hover({ path, line: position.lineNumber, column: position.column }),
        )
        return result ? toHover(result) : null
      } catch {
        return null
      }
    },
  })

  monaco.languages.registerCompletionItemProvider('yaml', {
    triggerCharacters: ['.', ':'],
    async provideCompletionItems(model, position): Promise<languages.CompletionList> {
      const path = pathOfModel(model)
      if (!path) return { suggestions: [] }
      flush(path)
      try {
        const result = await unwrap(
          window.playwerk.lsp.complete({
            path,
            line: position.lineNumber,
            column: position.column,
          }),
        )
        const word = model.getWordUntilPosition(position)
        const around = {
          startLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endLineNumber: position.lineNumber,
          endColumn: word.endColumn,
        }
        return {
          suggestions: result.items.map((entry) =>
            toCompletionItem(
              entry,
              kinds,
              monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              around,
            ),
          ),
          incomplete: result.isIncomplete,
        }
      } catch {
        return { suggestions: [] }
      }
    },
  })

  monaco.languages.registerDefinitionProvider('yaml', {
    async provideDefinition(model, position) {
      const path = pathOfModel(model)
      if (!path) return null
      flush(path)
      try {
        const locations = await unwrap(
          window.playwerk.lsp.definition({
            path,
            line: position.lineNumber,
            column: position.column,
          }),
        )
        return locations.map((location) => ({
          uri: monaco.Uri.parse(projectUri(location.path)),
          range: {
            startLineNumber: location.line,
            startColumn: location.column,
            endLineNumber: location.line,
            endColumn: location.column,
          },
        }))
      } catch {
        return null
      }
    },
  })

  // "Go to definition" asks the editor to open the place it found: another file of the project
  // opens in a tab, at the line.
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, selection) {
      const path = pathOfProjectUri(resource)
      if (path === undefined) return false
      const line =
        selection && 'startLineNumber' in selection
          ? selection.startLineNumber
          : (selection?.lineNumber ?? 1)
      const column =
        selection && 'startColumn' in selection ? selection.startColumn : (selection?.column ?? 1)
      void useEditorStore.getState().openFile(path, { line, column })
      return true
    },
  })
}
