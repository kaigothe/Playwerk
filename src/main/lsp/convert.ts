import type {
  CompletionEntry,
  CompletionKind,
  CompletionResult,
  DefinitionLocation,
  DiagnosticSeverity,
  EditorDiagnostic,
  HoverResult,
  TextRange,
} from '@shared/lsp'

/*
 * Conversions between the protocol and the window's form. Everything here is pure. The
 * protocol counts lines and columns from 0, Monaco from 1; both count UTF-16 code units, so
 * columns need no further conversion.
 */

interface LspPosition {
  line: number
  character: number
}
interface LspRange {
  start: LspPosition
  end: LspPosition
}

export const toLspPosition = (line: number, column: number): LspPosition => ({
  line: Math.max(0, line - 1),
  character: Math.max(0, column - 1),
})

export function fromLspRange(range: LspRange): TextRange {
  return {
    line: range.start.line + 1,
    column: range.start.character + 1,
    endLine: range.end.line + 1,
    endColumn: range.end.character + 1,
  }
}

/* ---------- hover ---------- */

type MarkedString = string | { language: string; value: string }

function markedToMarkdown(item: MarkedString): string {
  if (typeof item === 'string') return item
  return `\`\`\`${item.language}\n${item.value}\n\`\`\``
}

/** Hover contents come as a string, a MarkupContent, a MarkedString or a list of those. */
export function convertHover(result: unknown): HoverResult | null {
  if (typeof result !== 'object' || result === null) return null
  const { contents, range } = result as { contents?: unknown; range?: LspRange }
  if (contents === undefined || contents === null) return null

  let markdown: string
  if (Array.isArray(contents))
    markdown = (contents as MarkedString[]).map(markedToMarkdown).join('\n\n')
  else if (typeof contents === 'string') markdown = contents
  else if ('kind' in (contents as object)) {
    const content = contents as { kind: string; value: string }
    // Plain text must not be read as Markdown: its underscores and asterisks are just characters.
    markdown = content.kind === 'plaintext' ? escapeMarkdown(content.value) : content.value
  } else markdown = markedToMarkdown(contents as MarkedString)

  if (markdown.trim() === '') return null
  return { markdown, ...(range && { range: fromLspRange(range) }) }
}

export function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+\-.!|<>~])/g, '\\$1')
}

/* ---------- completion ---------- */

/** LSP CompletionItemKind → what the window distinguishes. */
const KIND_BY_NUMBER: Record<number, CompletionKind> = {
  1: 'text',
  2: 'property', // method
  3: 'property', // function
  4: 'property', // constructor
  5: 'property', // field
  6: 'variable',
  7: 'module', // class
  8: 'module', // interface
  9: 'module',
  10: 'property',
  11: 'value', // unit
  12: 'value',
  13: 'value', // enum
  14: 'keyword',
  15: 'snippet',
  17: 'text', // file
  20: 'value', // enum member
  21: 'value', // constant
}

const MAX_COMPLETIONS = 300

interface LspCompletionItem {
  label: string | { label: string }
  kind?: number
  detail?: string
  documentation?: string | { kind: string; value: string }
  insertText?: string
  insertTextFormat?: number
  textEdit?: { newText: string; range?: LspRange; insert?: LspRange }
  sortText?: string
  filterText?: string
}

export function convertCompletion(result: unknown): CompletionResult {
  const list = Array.isArray(result)
    ? (result as LspCompletionItem[])
    : ((result as { items?: LspCompletionItem[] } | null)?.items ?? [])
  const serverSaysIncomplete =
    !Array.isArray(result) && Boolean((result as { isIncomplete?: boolean } | null)?.isIncomplete)

  // The best matches first, as the server ranks them; the rest is asked for again while typing.
  const ranked = [...list].sort((a, b) =>
    (a.sortText ?? labelOf(a)).localeCompare(b.sortText ?? labelOf(b)),
  )
  const kept = ranked.slice(0, MAX_COMPLETIONS)

  return {
    items: kept.map(convertCompletionItem),
    isIncomplete: serverSaysIncomplete || ranked.length > kept.length,
  }
}

const labelOf = (item: LspCompletionItem): string =>
  typeof item.label === 'string' ? item.label : item.label.label

function convertCompletionItem(item: LspCompletionItem): CompletionEntry {
  const label = labelOf(item)
  const edit = item.textEdit
  const insertText = edit?.newText ?? item.insertText ?? label
  const range = edit?.range ?? edit?.insert
  const documentation =
    typeof item.documentation === 'string' ? item.documentation : item.documentation?.value

  return {
    label,
    kind: KIND_BY_NUMBER[item.kind ?? 1] ?? 'text',
    insertText,
    isSnippet: item.insertTextFormat === 2,
    ...(item.detail !== undefined && { detail: item.detail }),
    ...(documentation !== undefined && documentation !== '' && { documentation }),
    ...(range && { range: fromLspRange(range) }),
    ...(item.sortText !== undefined && { sortText: item.sortText }),
    ...(item.filterText !== undefined && { filterText: item.filterText }),
  }
}

/* ---------- definition ---------- */

interface LspLocation {
  uri?: string
  range?: LspRange
  targetUri?: string
  targetSelectionRange?: LspRange
  targetRange?: LspRange
}

/**
 * Locations the server found. `toPath` turns a URI into a path relative to the project, or
 * undefined for a place outside it (the Python source of a module, say): those are dropped,
 * because the editor opens only the project's own files.
 */
export function convertDefinition(
  result: unknown,
  toPath: (uri: string) => string | undefined,
): DefinitionLocation[] {
  const list =
    result === null || result === undefined ? [] : Array.isArray(result) ? result : [result]
  const locations: DefinitionLocation[] = []
  for (const entry of list as LspLocation[]) {
    const uri = entry.targetUri ?? entry.uri
    const range = entry.targetSelectionRange ?? entry.targetRange ?? entry.range
    const path = uri === undefined ? undefined : toPath(uri)
    if (path === undefined) continue
    locations.push({
      path,
      line: (range?.start.line ?? 0) + 1,
      column: (range?.start.character ?? 0) + 1,
    })
  }
  return locations
}

/* ---------- diagnostics ---------- */

const SEVERITY: Record<number, DiagnosticSeverity> = {
  1: 'error',
  2: 'warning',
  3: 'info',
  4: 'hint',
}

interface LspDiagnostic {
  range: LspRange
  severity?: number
  message: string
  source?: string
  code?: string | number | { value: string | number }
}

export function convertDiagnostics(
  diagnostics: unknown[],
  fallbackSource = 'Language server',
): EditorDiagnostic[] {
  return (diagnostics as LspDiagnostic[]).map((diagnostic) => {
    const code =
      typeof diagnostic.code === 'object' && diagnostic.code !== null
        ? diagnostic.code.value
        : diagnostic.code
    return {
      ...fromLspRange(diagnostic.range),
      // A diagnostic without severity is, by the protocol, the client's to rate.
      severity: SEVERITY[diagnostic.severity ?? 1] ?? 'error',
      message: diagnostic.message,
      source: diagnostic.source ?? fallbackSource,
      ...(code !== undefined && { code: String(code) }),
    }
  })
}
