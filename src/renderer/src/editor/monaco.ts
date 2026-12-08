import type * as Monaco from 'monaco-editor'
import { jinja2Configuration, jinja2Language } from './jinja2'
import { registerAppliesHover } from './applies-hover'
import { registerDocHover } from './doc-hover'
import { registerLspProviders } from './lsp-providers'
import { registerSnippetProvider } from './snippet-provider'
import { registerConflictLenses } from './conflict-lens'
import { registerVaultLenses } from './vault-lens'
import { installStyleShim } from './style-shim'
import { darkTheme, DARK_THEME, lightTheme, LIGHT_THEME } from './themes'

/*
 * Loads Monaco from the app's own files, once, on first use. It is a dynamic import so that
 * the large editor code is not read at startup, only when a file is opened; and it never loads
 * from a CDN (the default of @monaco-editor/react), which the CSP forbids and which would not
 * work offline.
 */

export type MonacoApi = typeof Monaco

let loading: Promise<MonacoApi> | undefined

export function loadMonaco(): Promise<MonacoApi> {
  loading ??= (async () => {
    // The development server has its own style tags and a CSP that allows them.
    if (!import.meta.env.DEV) installStyleShim()

    // Monaco's web worker (text diffing, word-based help): a separate file next to the page,
    // loaded as a worker from the same origin, which the CSP's script-src 'self' covers.
    const { default: EditorWorker } = await import('monaco-esm/editor/editor.worker.js?worker')
    ;(self as unknown as { MonacoEnvironment: Monaco.Environment }).MonacoEnvironment = {
      getWorker: () => new EditorWorker(),
    }

    await import('./monaco-features')
    const monaco = await import('monaco-esm/editor/editor.api.js')

    // Only the languages Ansible projects use. Each registers itself and loads its grammar when
    // first needed.
    await Promise.all([
      import('monaco-esm/languages/definitions/yaml/register.js'),
      import('monaco-esm/languages/definitions/ini/register.js'),
      import('monaco-esm/languages/definitions/markdown/register.js'),
      import('monaco-esm/languages/definitions/shell/register.js'),
    ])

    monaco.languages.register({
      id: 'jinja2',
      extensions: ['.j2', '.jinja', '.jinja2'],
      aliases: ['Jinja2', 'jinja2'],
    })
    monaco.languages.setMonarchTokensProvider('jinja2', jinja2Language)
    monaco.languages.setLanguageConfiguration('jinja2', jinja2Configuration)

    registerLspProviders(monaco as unknown as MonacoApi)

    registerSnippetProvider(monaco as unknown as MonacoApi)
    registerDocHover(monaco as unknown as MonacoApi)
    registerAppliesHover(monaco as unknown as MonacoApi)
    registerVaultLenses(monaco as unknown as MonacoApi)
    registerConflictLenses(monaco as unknown as MonacoApi)

    monaco.editor.defineTheme(DARK_THEME, darkTheme)
    monaco.editor.defineTheme(LIGHT_THEME, lightTheme)
    return monaco as unknown as MonacoApi
  })()
  return loading
}

export const themeName = (theme: 'dark' | 'light'): string =>
  theme === 'dark' ? DARK_THEME : LIGHT_THEME
