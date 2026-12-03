/*
 * What the editor gets from the language server, in the form the window uses: project-relative
 * paths, and positions like Monaco's (1-based line and column). The main process converts from
 * and to the protocol's own form (file URIs, 0-based positions).
 */

export type LspState = 'stopped' | 'starting' | 'ready' | 'restarting' | 'failed'

export interface LspStatus {
  state: LspState
  /** Why it is restarting or failed: the last exit or error. */
  reason?: string
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info' | 'hint'

/** A part of the text, 1-based and including the end column, like Monaco's ranges. */
export interface TextRange {
  line: number
  column: number
  endLine: number
  endColumn: number
}

export interface EditorDiagnostic extends TextRange {
  severity: DiagnosticSeverity
  message: string
  /** Who found it: `ansible-lint`, `Ansible [YAML]`, `Playwerk`, ... */
  source: string
  code?: string
}

export interface HoverResult {
  /** Markdown. The window renders it without letting it run anything. */
  markdown: string
  range?: TextRange
}

export const completionKinds = [
  'module',
  'property',
  'keyword',
  'variable',
  'value',
  'snippet',
  'text',
] as const
export type CompletionKind = (typeof completionKinds)[number]

export interface CompletionEntry {
  label: string
  kind: CompletionKind
  detail?: string
  /** Markdown. */
  documentation?: string
  insertText: string
  /** `insertText` is a snippet with `${1:placeholders}`. */
  isSnippet: boolean
  /** The text to replace; without it the word before the cursor is replaced. */
  range?: TextRange
  sortText?: string
  filterText?: string
}

export interface CompletionResult {
  items: CompletionEntry[]
  /** There were more; ask again as the user types. */
  isIncomplete: boolean
}

export interface DefinitionLocation {
  /** Path relative to the project. Targets outside the project are left out. */
  path: string
  line: number
  column: number
}

export type LspEvent =
  | { type: 'status'; status: LspStatus }
  | { type: 'diagnostics'; path: string; diagnostics: EditorDiagnostic[] }

/** `ansible` for files that are playbooks or parts of roles; `yaml` for other YAML files. */
export type LspLanguageId = 'ansible' | 'yaml'
