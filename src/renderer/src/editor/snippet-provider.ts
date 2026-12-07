import type { languages } from 'monaco-editor'
import type { MonacoApi } from './monaco'
import { useSnippetStore } from '@renderer/stores/snippet-store'

/**
 * The snippets in the completion list of YAML files: Monaco takes the body as a snippet, with
 * tab stops for the placeholders (`${1:default}`); the lines after the first follow the indent
 * of the line the snippet is put into.
 */
export function registerSnippetProvider(monaco: MonacoApi): void {
  monaco.languages.registerCompletionItemProvider('yaml', {
    provideCompletionItems(model, position): languages.CompletionList {
      const word = model.getWordUntilPosition(position)
      const range = {
        startLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endLineNumber: position.lineNumber,
        endColumn: word.endColumn,
      }
      const snippets = useSnippetStore.getState().list?.snippets ?? []
      return {
        suggestions: snippets.map((snippet) => ({
          label: {
            label: snippet.name,
            description: snippet.scope === 'team' ? 'team' : 'personal',
          },
          kind: monaco.languages.CompletionItemKind.Snippet,
          detail: snippet.description,
          insertText: snippet.body.trimEnd(),
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          range,
          // Behind the language server's own entries, not between them.
          sortText: `~${snippet.name}`,
        })),
      }
    },
  })
}
