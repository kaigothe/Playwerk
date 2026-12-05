import type { editor } from 'monaco-editor'
import type { MonacoApi } from './monaco'

/**
 * What Tab inserts of a module name: up to and including the next dot after what is typed
 * (`ans` with `ansible.builtin.apt` gives `ansible.`). Undefined when nothing is left to take in
 * parts: there is no further dot, or the typed text is not the start of the name.
 */
export function nextPart(typed: string, full: string): string | undefined {
  if (!full.toLowerCase().startsWith(typed.toLowerCase())) return undefined
  const dot = full.indexOf('.', typed.length)
  return dot < 0 ? undefined : full.slice(0, dot + 1)
}

/** The parts of Monaco's suggest controller that are used here; it is not part of the typed API. */
interface SuggestController {
  widget?: {
    value?: {
      getFocusedItem?: () => {
        item?: {
          completion?: { kind?: number; insertText?: string; insertTextRules?: number }
          editStart?: { lineNumber: number; column: number }
        }
      } | null
    }
  }
  acceptSelectedSuggestion?: (keepAlternatives: boolean, alternativeOverwrite: boolean) => void
}

/**
 * With the suggestions open, Tab takes the selected module name one part at a time (`ansible.`,
 * then `builtin.`, then the module) and keeps the list open; Shift+Tab takes all of it. For
 * anything that is not a module name Tab works as it always did.
 */
export function registerPartialAccept(
  monaco: MonacoApi,
  instance: editor.IStandaloneCodeEditor,
): void {
  const controller = () =>
    instance.getContribution('editor.contrib.suggestController') as SuggestController | null
  const acceptAll = () => controller()?.acceptSelectedSuggestion?.(false, false)
  const context = 'suggestWidgetVisible && textInputFocus && !editorReadonly'

  instance.addCommand(
    monaco.KeyCode.Tab,
    () => {
      const focused = controller()?.widget?.value?.getFocusedItem?.()?.item
      const completion = focused?.completion
      const start = focused?.editStart
      const model = instance.getModel()
      const cursor = instance.getPosition()
      if (
        !completion ||
        !start ||
        !model ||
        !cursor ||
        completion.kind !== monaco.languages.CompletionItemKind.Module ||
        completion.insertText === undefined
      ) {
        acceptAll()
        return
      }
      const typed = model.getValueInRange({
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: cursor.lineNumber,
        endColumn: cursor.column,
      })
      const part = nextPart(typed, completion.insertText)
      // A module is a snippet (name, colon, placeholders): only plain text before the first dot counts.
      if (part === undefined || part.includes('$')) {
        acceptAll()
        return
      }
      instance.executeEdits('playwerk.partial-accept', [
        {
          range: {
            startLineNumber: start.lineNumber,
            startColumn: start.column,
            endLineNumber: cursor.lineNumber,
            endColumn: cursor.column,
          },
          text: part,
        },
      ])
      instance.trigger('playwerk.partial-accept', 'editor.action.triggerSuggest', {})
    },
    context,
  )
  instance.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Tab, acceptAll, context)
}
