import type { EditorLanguage } from './languages'

/**
 * The text of the open files. In the app these are Monaco models (they keep undo history and
 * tell when the text differs from what is on disk); the editor's logic only talks to this
 * interface, so it can be tested without Monaco.
 */
export interface EditorModels {
  create: (id: string, content: string, language: EditorLanguage) => void
  has: (id: string) => boolean
  getValue: (id: string) => string
  /** Replaces the text with what was read from disk; counts as saved. */
  replace: (id: string, content: string) => void
  /** Removes spaces and tabs at the end of lines, as one edit the user can undo. Optional: not every implementation has it. */
  trimTrailingWhitespace?: (id: string) => void
  /** Makes the text end with a line break (not for an empty text), as one edit the user can undo. Optional. */
  ensureFinalNewline?: (id: string) => void
  /** Puts text in front of a line (1-based), or after the last line when `atEnd`; one edit the user can undo. Optional. */
  insertText?: (id: string, line: number, text: string, atEnd: boolean) => void
  /** Makes the text this one with the smallest edit (only the lines that differ); one step in the undo history. Optional. */
  setText?: (id: string, text: string) => void
  /** The text now is what is on disk. */
  markSaved: (id: string) => void
  isDirty: (id: string) => boolean
  /** The text's version; it goes up with every change, also by undo. */
  getVersion: (id: string) => number
  /** Called after each change of the text. */
  onContentChange: (listener: (id: string) => void) => () => void
  /** Called when a model starts or stops differing from what is on disk. */
  onDirtyChange: (listener: (id: string, dirty: boolean) => void) => () => void
  dispose: (id: string) => void
}
