import type { editor } from 'monaco-editor'
import { SCROLLBAR_COLORS } from '@shared/scrollbar'

/*
 * Editor themes in the brand colours (docs/DECISIONS.md): Nacht #0f1115 as the dark background,
 * Türkis #3FB8AF / Türkis dunkel #2A8A83 as accent, Signalrot #EF4B4B for errors.
 */

export const DARK_THEME = 'playwerk-dark'
export const LIGHT_THEME = 'playwerk-light'

export const darkTheme: editor.IStandaloneThemeData = {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '7d8590', fontStyle: 'italic' },
    { token: 'string', foreground: 'a5d6a7' },
    { token: 'number', foreground: 'f2c879' },
    { token: 'keyword', foreground: '3fb8af' },
    { token: 'type.identifier', foreground: '7fd6cf' },
    { token: 'delimiter.jinja2', foreground: 'ef4b4b' },
    { token: 'type', foreground: '3fb8af' },
  ],
  colors: {
    'editor.background': '#0f1115',
    'editor.foreground': '#e6e8eb',
    'editorLineNumber.foreground': '#4b525c',
    'editorLineNumber.activeForeground': '#8b93a1',
    'editor.lineHighlightBackground': '#161a21',
    'editor.selectionBackground': '#2a8a8366',
    'editorCursor.foreground': '#3fb8af',
    'editorIndentGuide.background1': '#1d232c',
    'editorWidget.background': '#161a21',
    'editorError.foreground': '#ef4b4b',
    'scrollbarSlider.background': SCROLLBAR_COLORS.dark.thumb,
    'scrollbarSlider.hoverBackground': SCROLLBAR_COLORS.dark.hover,
    'scrollbarSlider.activeBackground': SCROLLBAR_COLORS.dark.active,
  },
}

export const lightTheme: editor.IStandaloneThemeData = {
  base: 'vs',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '6a737d', fontStyle: 'italic' },
    { token: 'string', foreground: '2f7a3d' },
    { token: 'number', foreground: '9a6700' },
    { token: 'keyword', foreground: '2a8a83' },
    { token: 'type.identifier', foreground: '1f6f69' },
    { token: 'delimiter.jinja2', foreground: 'c93a3a' },
    { token: 'type', foreground: '2a8a83' },
  ],
  colors: {
    'editor.background': '#ffffff',
    'editor.foreground': '#1a1d23',
    'editorLineNumber.foreground': '#a0a7b0',
    'editorLineNumber.activeForeground': '#5b636e',
    'editor.lineHighlightBackground': '#f4f6f8',
    'editor.selectionBackground': '#3fb8af44',
    'editorCursor.foreground': '#2a8a83',
    'editorError.foreground': '#c93a3a',
    'scrollbarSlider.background': SCROLLBAR_COLORS.light.thumb,
    'scrollbarSlider.hoverBackground': SCROLLBAR_COLORS.light.hover,
    'scrollbarSlider.activeBackground': SCROLLBAR_COLORS.light.active,
  },
}
