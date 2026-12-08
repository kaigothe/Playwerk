import type * as Monaco from 'monaco-editor'
import { findConflictBlocks } from './conflict-blocks'

/** Colours the two parts of each conflict block and its marker lines; returns what to dispose. */
export function attachConflictDecorations(instance: Monaco.editor.IStandaloneCodeEditor): {
  dispose: () => void
} {
  const collection = instance.createDecorationsCollection()
  const mark = () => {
    const model = instance.getModel()
    const blocks = model ? findConflictBlocks(model.getValue()) : []
    const whole = (from: number, to: number, className: string) =>
      from > to
        ? []
        : [
            {
              range: { startLineNumber: from, startColumn: 1, endLineNumber: to, endColumn: 1 },
              options: { isWholeLine: true, className },
            },
          ]
    collection.set(
      blocks.flatMap((block) => [
        ...whole(block.start, block.start, 'playwerk-conflict-marker'),
        ...whole(block.start + 1, (block.base ?? block.mid) - 1, 'playwerk-conflict-upper'),
        ...(block.base ? whole(block.base, block.mid - 1, 'playwerk-conflict-base') : []),
        ...whole(block.mid, block.mid, 'playwerk-conflict-marker'),
        ...whole(block.mid + 1, block.end - 1, 'playwerk-conflict-lower'),
        ...whole(block.end, block.end, 'playwerk-conflict-marker'),
      ]),
    )
  }
  const watchers = [instance.onDidChangeModel(mark), instance.onDidChangeModelContent(mark)]
  mark()
  return {
    dispose: () => {
      watchers.forEach((watcher) => watcher.dispose())
      collection.clear()
    },
  }
}
