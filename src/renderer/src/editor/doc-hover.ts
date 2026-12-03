import type { IMarkdownString } from 'monaco-editor'
import { useDocsStore } from '@renderer/stores/docs-store'
import type { MonacoApi } from './monaco'

/**
 * The documentation of a variable (the `#|` lines above it), shown on hover wherever the name
 * stands: on the variable itself, in `{{ name }}`, in a template. Monaco renders the Markdown with
 * its own renderer, which leaves out HTML, scripts and links that are not safe: nothing the author
 * of a comment wrote can run.
 */
export function registerDocHover(monaco: MonacoApi): void {
  for (const language of ['yaml', 'jinja2']) {
    monaco.languages.registerHoverProvider(language, {
      async provideHover(model, position) {
        const word = model.getWordAtPosition(position)
        if (!word || !/^[A-Za-z_]\w*$/.test(word.word)) return null
        const docs = await useDocsStore.getState().ensure()
        const doc = Object.hasOwn(docs, word.word) ? docs[word.word] : undefined
        if (!doc) return null
        const contents: IMarkdownString[] = [
          // Not trusted: no commands, no HTML (the defaults, said out loud).
          { value: doc.markdown, isTrusted: false, supportHtml: false },
          { value: `*${doc.path}:${doc.line}*`, isTrusted: false, supportHtml: false },
        ]
        return {
          contents,
          range: {
            startLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endLineNumber: position.lineNumber,
            endColumn: word.endColumn,
          },
        }
      },
    })
  }
}
