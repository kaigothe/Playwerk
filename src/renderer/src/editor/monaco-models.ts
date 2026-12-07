import { minimalEdit } from './minimal-edit'
import type { editor, IRange } from 'monaco-editor'
import type { EditorLanguage } from './languages'
import type { MonacoApi } from './monaco'
import type { EditorRuntime } from './runtime'

interface Entry {
  model: editor.ITextModel
  /** The model's version when it was last saved; undoing back to it makes the model clean again. */
  savedVersion: number
  dirty: boolean
}

/** Models for the editor, made with Monaco. */
export function createMonacoModels(monaco: MonacoApi): EditorRuntime['models'] {
  const entries = new Map<string, Entry>()
  const listeners = new Set<(id: string, dirty: boolean) => void>()
  const contentListeners = new Set<(id: string) => void>()

  const update = (id: string, entry: Entry) => {
    const dirty = entry.model.getAlternativeVersionId() !== entry.savedVersion
    if (dirty === entry.dirty) return
    entry.dirty = dirty
    for (const listener of listeners) listener(id, dirty)
  }

  const get = (id: string): Entry => {
    const entry = entries.get(id)
    if (!entry) throw new Error(`No editor model for ${id}`)
    return entry
  }

  return {
    create(id, content, language: EditorLanguage) {
      // The uri is only a name for Monaco; the language is set explicitly, from the file name.
      const model = monaco.editor.createModel(
        content,
        language,
        monaco.Uri.parse(`playwerk-tab:/${id}`),
      )
      const entry: Entry = { model, savedVersion: model.getAlternativeVersionId(), dirty: false }
      entries.set(id, entry)
      model.onDidChangeContent(() => {
        update(id, entry)
        for (const listener of contentListeners) listener(id)
      })
    },
    has: (id) => entries.has(id),
    getValue: (id) => get(id).model.getValue(),
    replace(id, content) {
      const entry = get(id)
      // As an edit, not setValue: the user can undo a reload they did not want.
      entry.model.pushEditOperations(
        [],
        [{ range: entry.model.getFullModelRange(), text: content }],
        () => null,
      )
      entry.savedVersion = entry.model.getAlternativeVersionId()
      update(id, entry)
    },
    trimTrailingWhitespace(id) {
      const { model } = get(id)
      const edits: Array<{ range: IRange; text: string }> = []
      for (let line = 1; line <= model.getLineCount(); line++) {
        const last = model.getLineMaxColumn(line)
        const first = model.getLineLastNonWhitespaceColumn(line)
        if (first < last) {
          edits.push({
            range: {
              startLineNumber: line,
              startColumn: first,
              endLineNumber: line,
              endColumn: last,
            },
            text: '',
          })
        }
      }
      if (edits.length > 0) model.pushEditOperations([], edits, () => null)
    },
    ensureFinalNewline(id) {
      const { model } = get(id)
      const last = model.getLineCount()
      if (model.getValueLength() === 0 || model.getLineMaxColumn(last) === 1) return
      const column = model.getLineMaxColumn(last)
      model.pushEditOperations(
        [],
        [
          {
            range: {
              startLineNumber: last,
              startColumn: column,
              endLineNumber: last,
              endColumn: column,
            },
            text: model.getEOL(),
          },
        ],
        () => null,
      )
    },
    setText(id, text) {
      const { model } = get(id)
      // Only the lines that differ are replaced: the cursor, the folds and the undo history of the
      // rest stay as they are, and undo takes back the whole change in one step.
      const edit = minimalEdit(model.getValue(), text)
      if (!edit) return
      const from = model.getPositionAt(edit.start)
      const to = model.getPositionAt(edit.end)
      model.pushStackElement()
      model.pushEditOperations(
        [],
        [
          {
            range: {
              startLineNumber: from.lineNumber,
              startColumn: from.column,
              endLineNumber: to.lineNumber,
              endColumn: to.column,
            },
            text: edit.text,
          },
        ],
        () => null,
      )
      model.pushStackElement()
    },
    insertText(id, line, text, atEnd) {
      const { model } = get(id)
      const where = atEnd
        ? { line: model.getLineCount(), column: model.getLineMaxColumn(model.getLineCount()) }
        : { line: Math.min(line, model.getLineCount()), column: 1 }
      // A stop in the undo history in front of it: undo takes back just this.
      model.pushStackElement()
      model.pushEditOperations(
        [],
        [
          {
            range: {
              startLineNumber: where.line,
              startColumn: where.column,
              endLineNumber: where.line,
              endColumn: where.column,
            },
            text,
          },
        ],
        () => null,
      )
      model.pushStackElement()
    },
    markSaved(id) {
      const entry = get(id)
      entry.savedVersion = entry.model.getAlternativeVersionId()
      update(id, entry)
    },
    isDirty: (id) => get(id).dirty,
    getVersion: (id) => get(id).model.getVersionId(),
    onContentChange(listener) {
      contentListeners.add(listener)
      return () => contentListeners.delete(listener)
    },
    onDirtyChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose(id) {
      entries.get(id)?.model.dispose()
      entries.delete(id)
    },
    getModel: (id) => entries.get(id)?.model,
  }
}
