import { useEditorStore } from '@renderer/stores/editor-store'
import { useGitStore } from '@renderer/stores/git-store'
import i18n from '@renderer/i18n'
import type { MonacoApi } from './monaco'
import { findConflictBlocks, mineIs, resolveBlock, type Take } from './conflict-blocks'

const TAKE_COMMAND = 'playwerk.conflict.take'

/**
 * "Take mine / theirs / both" above each conflict block Git left in a file (M6-11). What counts
 * as "mine" depends on the running operation: in a rebase the lower part is the user's own commit.
 */
export function registerConflictLenses(monaco: MonacoApi): void {
  monaco.editor.registerCommand(
    TAKE_COMMAND,
    (_accessor, uri: unknown, line: unknown, take: unknown) => {
      if (typeof uri !== 'string' || typeof line !== 'number') return
      if (take !== 'upper' && take !== 'lower' && take !== 'both') return
      const model = monaco.editor.getModel(monaco.Uri.parse(uri))
      if (!model) return
      const text = model.getValue()
      const block = findConflictBlocks(text).find((each) => each.start === line)
      if (!block) return
      const next = resolveBlock(text, block, take as Take)
      // One edit over the whole file keeps undo to a single step.
      model.pushEditOperations([], [{ range: model.getFullModelRange(), text: next }], () => null)
    },
  )

  monaco.languages.registerCodeLensProvider('*', {
    provideCodeLenses(model) {
      const id = model.uri.path.replace(/^\//, '')
      if (!useEditorStore.getState().tabs.some((tab) => tab.id === id)) {
        return { lenses: [], dispose() {} }
      }
      const mine = mineIs(useGitStore.getState().overview?.operation)
      const theirs = mine === 'upper' ? 'lower' : 'upper'
      const uri = model.uri.toString()
      const lenses = findConflictBlocks(model.getValue()).flatMap((block) =>
        (
          [
            ['mine', mine],
            ['theirs', theirs],
            ['both', 'both'],
          ] as const
        ).map(([key, take]) => ({
          range: {
            startLineNumber: block.start,
            startColumn: 1,
            endLineNumber: block.start,
            endColumn: 1,
          },
          command: {
            id: TAKE_COMMAND,
            title: i18n.t(`gitView.conflict.${key}`),
            arguments: [uri, block.start, take],
          },
        })),
      )
      return { lenses, dispose() {} }
    },
  })
}
