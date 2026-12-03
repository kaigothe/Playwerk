import type { editor, IMarkdownString, languages } from 'monaco-editor'
import type {
  CompletionEntry,
  CompletionKind,
  DiagnosticSeverity,
  EditorDiagnostic,
  HoverResult,
  TextRange,
} from '@shared/lsp'

/*
 * What the language server says, in the types Monaco wants. Pure; the Monaco values it needs
 * (severity and kind numbers) are passed in, so this does not load Monaco itself.
 */

export type MarkerSeverities = { Error: number; Warning: number; Info: number; Hint: number }

const SEVERITY_KEY: Record<DiagnosticSeverity, keyof MarkerSeverities> = {
  error: 'Error',
  warning: 'Warning',
  info: 'Info',
  hint: 'Hint',
}

export function toMarkers(
  diagnostics: EditorDiagnostic[],
  severities: MarkerSeverities,
): editor.IMarkerData[] {
  return diagnostics.map((diagnostic) => ({
    severity: severities[SEVERITY_KEY[diagnostic.severity]],
    message: diagnostic.message,
    source: diagnostic.source,
    startLineNumber: diagnostic.line,
    startColumn: diagnostic.column,
    endLineNumber: diagnostic.endLine,
    // A finding that covers nothing (end before start) still has to be visible.
    endColumn:
      diagnostic.endLine === diagnostic.line && diagnostic.endColumn <= diagnostic.column
        ? diagnostic.column + 1
        : diagnostic.endColumn,
    ...(diagnostic.code !== undefined && { code: diagnostic.code }),
  }))
}

/**
 * Markdown from the server or from ansible-doc. It is not trusted: no command links, no HTML. Links
 * to web pages work, and the app opens them in the browser, https only.
 */
export function markdown(value: string): IMarkdownString {
  return { value, isTrusted: false, supportHtml: false }
}

const range = (r: TextRange) => ({
  startLineNumber: r.line,
  startColumn: r.column,
  endLineNumber: r.endLine,
  endColumn: r.endColumn,
})

export function toHover(result: HoverResult): languages.Hover {
  return {
    contents: [markdown(result.markdown)],
    ...(result.range && { range: range(result.range) }),
  }
}

export type CompletionKinds = Record<
  'Module' | 'Property' | 'Keyword' | 'Variable' | 'Value' | 'Snippet' | 'Text',
  number
>

const KIND_KEY: Record<CompletionKind, keyof CompletionKinds> = {
  module: 'Module',
  property: 'Property',
  keyword: 'Keyword',
  variable: 'Variable',
  value: 'Value',
  snippet: 'Snippet',
  text: 'Text',
}

export function toCompletionItem(
  entry: CompletionEntry,
  kinds: CompletionKinds,
  snippetRule: number,
  /** Used when the server named no range: the word under the cursor. */
  fallbackRange: ReturnType<typeof range>,
): languages.CompletionItem {
  return {
    label: entry.label,
    kind: kinds[KIND_KEY[entry.kind]],
    insertText: entry.insertText,
    range: entry.range ? range(entry.range) : fallbackRange,
    ...(entry.isSnippet && { insertTextRules: snippetRule }),
    ...(entry.detail !== undefined && { detail: entry.detail }),
    ...(entry.documentation !== undefined && { documentation: markdown(entry.documentation) }),
    ...(entry.sortText !== undefined && { sortText: entry.sortText }),
    ...(entry.filterText !== undefined && { filterText: entry.filterText }),
  }
}

export const PROJECT_SCHEME = 'playwerk-project'

/** A place in the project, as a URI Monaco can hold; the editor opener turns it back into a file. */
export function projectUri(path: string): string {
  return `${PROJECT_SCHEME}:/${path.split('/').map(encodeURIComponent).join('/')}`
}

export function pathOfProjectUri(uri: { scheme: string; path: string }): string | undefined {
  if (uri.scheme !== PROJECT_SCHEME) return undefined
  return decodeURIComponent(uri.path.replace(/^\//, ''))
}
