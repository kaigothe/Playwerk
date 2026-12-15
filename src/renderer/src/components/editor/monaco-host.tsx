import { dedentLines } from '@shared/snippet'
import { useSnippetStore } from '@renderer/stores/snippet-store'
import { useRenameStore } from '@renderer/stores/rename-store'
import { useEffect, useRef, useState } from 'react'
import type { editor } from 'monaco-editor'
import i18n from '@renderer/i18n'
import { languageLabels, languageFor } from '@renderer/editor/languages'
import { themeName } from '@renderer/editor/monaco'
import { registerPartialAccept } from '@renderer/editor/partial-accept'
import { getRuntime, type EditorRuntime } from '@renderer/editor/runtime'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useThemeStore } from '@renderer/stores/theme-store'
import { useVaultStore } from '@renderer/stores/vault-store'
import { docCommentLines } from '@shared/doc-comments'
import { styleDocLines } from '@shared/doc-markdown-style'
import { attachConflictDecorations } from '@renderer/editor/conflict-decorations'
import { attachDocBlocks } from '@renderer/editor/doc-render'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { SCROLLBAR_SIZE } from '@shared/scrollbar'
import { LspStatusLine } from './lsp-status-line'

/** Font size and line height (a multiple of the normal one) of the heading size classes. */
function headingSize(className: string): { fontSize?: string; lineHeight?: number } {
  switch (className) {
    // The size itself is set by the CSS class; these tell Monaco to measure the line (cursor, selection).
    case 'pw-md-s1':
      return { fontSize: '1.5em', lineHeight: 1.5 }
    case 'pw-md-s2':
      return { fontSize: '1.3em', lineHeight: 1.35 }
    case 'pw-md-s3':
      return { fontSize: '1.15em', lineHeight: 1.2 }
    default:
      return {}
  }
}

interface MonacoHostProps {
  tabId: string
  path: string
  onSave: () => void
}

/**
 * The one Monaco editor of the window. It shows the model of the active tab; switching tabs
 * swaps the model and brings back the cursor and scroll position the tab had.
 */
export function MonacoHost({ tabId, path, onSave }: MonacoHostProps) {
  const container = useRef<HTMLDivElement>(null)
  const editorRef = useRef<editor.IStandaloneCodeEditor | undefined>(undefined)
  const viewStates = useRef(new Map<string, editor.ICodeEditorViewState | null>())
  const shownTab = useRef<string | undefined>(undefined)
  const saveRef = useRef(onSave)
  const pathRef = useRef(path)
  useEffect(() => {
    saveRef.current = onSave
    pathRef.current = path
  })

  const [runtime, setRuntime] = useState<EditorRuntime>()
  // The cursor position belongs to the tab it was read in; another tab has none until it moves.
  const [cursor, setCursor] = useState<{ tabId: string; line: number; column: number }>()
  const theme = useThemeStore((state) => state.theme)
  const jump = useEditorStore((state) => state.jump)
  const consumeJump = useEditorStore((state) => state.consumeJump)

  useEffect(() => {
    let alive = true
    void getRuntime().then((loaded) => alive && setRuntime(loaded))
    return () => {
      alive = false
    }
  }, [])

  // Create the editor once, when Monaco is there.
  useEffect(() => {
    if (!runtime || !container.current) return
    const { monaco } = runtime
    const instance = monaco.editor.create(container.current, {
      theme: themeName(useThemeStore.getState().theme),
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      // The same width as the other scrollbars of the app (colours: see the theme).
      scrollbar: {
        verticalScrollbarSize: SCROLLBAR_SIZE,
        horizontalScrollbarSize: SCROLLBAR_SIZE,
        useShadows: false,
      },
      fontFamily: "'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
      fontSize: 13,
      lineHeight: 22,
      tabSize: 2,
      insertSpaces: true,
      renderWhitespace: 'selection',
      // The YAML grammar calls an unquoted word a string; suggestions must also open for those
      // (a module name typed under "- name:" is one).
      quickSuggestions: { other: true, comments: false, strings: true },
      // The page is not for everyone's eyes alone: keep screen readers working.
      accessibilitySupport: 'auto',
      // Headings of a `#|` block are larger than the text (a decoration with its own font size).
      allowVariableFonts: true,
      ariaLabel: i18n.t('nav.editor'),
    })
    editorRef.current = instance
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current())
    registerPartialAccept(monaco, instance)
    instance.addAction({
      id: 'playwerk.vault.encryptSelection',
      label: i18n.t('vault.encrypt.action'),
      contextMenuGroupId: 'modification',
      precondition: 'editorHasSelection && !editorReadonly',
      run: (ed) => {
        const selection = ed.getSelection()
        const model = ed.getModel()
        if (!selection || !model || selection.isEmpty()) return
        const text = model.getValueInRange(selection)
        useVaultStore.getState().startEncrypt(text, (yaml) => {
          // The selected text is replaced by the encrypted variable; it was typed for this.
          ed.executeEdits('playwerk-vault', [{ range: selection, text: yaml }])
          ed.focus()
        })
      },
    })
    // Lines of `#|` documentation are shown quieter than code and ordinary comments.
    const docLines = instance.createDecorationsCollection()
    // ... and their Markdown is styled like Xcode does: signs in the accent colour, bold headings.
    const docStyle = instance.createDecorationsCollection()
    const markDocLines = () => {
      const model = instance.getModel()
      const lines =
        model && model.getLanguageId() === 'yaml' ? docCommentLines(model.getValue()) : []
      docStyle.set(
        model && model.getLanguageId() === 'yaml'
          ? styleDocLines(model.getValue()).map((range) => ({
              range: {
                startLineNumber: range.line,
                startColumn: range.startColumn,
                endLineNumber: range.line,
                endColumn: range.endColumn,
              },
              options: {
                inlineClassName: range.className,
                // Headings are larger than the text, as in Xcode.
                ...headingSize(range.className),
              },
            }))
          : [],
      )
      docLines.set(
        lines.map((line) => ({
          range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
          options: { isWholeLine: true, className: 'playwerk-doc-line' },
        })),
      )
    }
    const conflicts = attachConflictDecorations(instance)
    const docWatchers = [
      instance.onDidChangeModel(markDocLines),
      instance.onDidChangeModelContent(markDocLines),
    ]
    markDocLines()
    // The same blocks as rendered text, while the cursor is elsewhere.
    const docBlocks = attachDocBlocks(instance, {
      enabled: () => useSettingsStore.getState().settings?.renderDocBlocks !== false,
      openLink: (url) => void window.playwerk.shell.openExternal({ url }),
    })
    const unwatchSettings = useSettingsStore.subscribe(() => docBlocks.refresh())
    // "Save selection as snippet" in the context menu (and F1): the lines of the selection.
    const saveSnippet = instance.addAction({
      id: 'playwerk.saveSnippet',
      label: i18n.t('snippets.saveSelection'),
      contextMenuGroupId: '9_playwerk',
      contextMenuOrder: 1,
      run: (editor) => {
        const model = editor.getModel()
        const selection = editor.getSelection()
        if (!model || !selection) return
        // Whole lines; a selection that ends at the start of a line does not take that line.
        const last =
          selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber
            ? selection.endLineNumber - 1
            : selection.endLineNumber
        const lines: string[] = []
        for (let line = selection.startLineNumber; line <= last; line++)
          lines.push(model.getLineContent(line))
        useSnippetStore.getState().openSave(dedentLines(lines))
      },
    })
    // Rename a variable, handler or tag in the whole project (M9); F2, as in other editors.
    const rename = instance.addAction({
      id: 'playwerk.renameInProject',
      label: i18n.t('refactor.action'),
      keybindings: [monaco.KeyCode.F2],
      contextMenuGroupId: '1_modification',
      contextMenuOrder: 1.5,
      run: (editor) => {
        const model = editor.getModel()
        const position = editor.getPosition()
        if (!model || !position) return
        useRenameStore
          .getState()
          .openAt(model.getValue(), position.lineNumber, position.column, pathRef.current)
      },
    })
    const subscription = instance.onDidChangeCursorPosition((event) => {
      const tab = shownTab.current ?? ''
      setCursor({ tabId: tab, line: event.position.lineNumber, column: event.position.column })
      // The editor goes away when another area is open: the position stays for inserting from there.
      if (tab !== '') {
        useEditorStore.getState().setCursor(tab, event.position.lineNumber, event.position.column)
      }
    })
    return () => {
      docWatchers.forEach((watcher) => watcher.dispose())
      conflicts.dispose()
      unwatchSettings()
      docBlocks.dispose()
      subscription.dispose()
      saveSnippet.dispose()
      rename.dispose()
      instance.dispose()
      editorRef.current = undefined
      shownTab.current = undefined
    }
  }, [runtime])

  useEffect(() => {
    if (runtime) runtime.monaco.editor.setTheme(themeName(theme))
  }, [runtime, theme])

  // Show the model of this tab.
  useEffect(() => {
    const instance = editorRef.current
    if (!runtime || !instance) return
    const previous = shownTab.current
    if (previous !== undefined && previous !== tabId) {
      viewStates.current.set(previous, instance.saveViewState())
    }
    const model = runtime.models.getModel(tabId)
    if (!model) return
    instance.setModel(model)
    shownTab.current = tabId
    const state = viewStates.current.get(tabId)
    if (state) instance.restoreViewState(state)
    // The editor is ready only after a while; the user may have opened a dialog in the meantime
    // (rename, new file) and must not lose it.
    if (!document.querySelector('[role="dialog"]')) instance.focus()
  }, [runtime, tabId])

  // A jump to a line (from the error list, the host explorer, ...).
  useEffect(() => {
    const instance = editorRef.current
    if (!instance || !jump || jump.tabId !== tabId || shownTab.current !== tabId) return
    const line = Math.max(1, jump.target.line)
    const column = Math.max(1, jump.target.column ?? 1)
    if (jump.target.endLine !== undefined) {
      const endLine = Math.max(line, jump.target.endLine)
      // Selected from the end back to the start, so that the cursor stays at the start of the block.
      instance.setSelection({
        selectionStartLineNumber: endLine,
        selectionStartColumn: instance.getModel()?.getLineMaxColumn(endLine) ?? 1,
        positionLineNumber: line,
        positionColumn: 1,
      })
      instance.revealLinesInCenterIfOutsideViewport(line, endLine)
    } else {
      instance.revealLineInCenter(line)
      instance.setPosition({ lineNumber: line, column })
    }
    if (jump.target.focus !== false && !document.querySelector('[role="dialog"]')) instance.focus()
    consumeJump()
  }, [jump, tabId, consumeJump, runtime])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={container} className="min-h-0 flex-1" data-testid="monaco" />
      <div
        className="flex items-center gap-4 border-t px-3 py-1 text-xs text-muted-foreground"
        data-testid="editor-status"
      >
        <span data-testid="editor-language">{languageLabels[languageFor(path)]}</span>
        <LspStatusLine path={path} />
        {cursor?.tabId === tabId && (
          <span data-testid="editor-position">
            {cursor.line}:{cursor.column}
          </span>
        )}
      </div>
    </div>
  )
}
