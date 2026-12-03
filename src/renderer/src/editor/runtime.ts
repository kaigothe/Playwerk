import type { editor } from 'monaco-editor'
import type { EditorModels } from './models'
import type { MonacoApi } from './monaco'

/** Monaco and the models made with it. Created on first use. */
export interface EditorRuntime {
  monaco: MonacoApi
  models: EditorModels & {
    /** The Monaco model of a tab, for showing it in the editor. */
    getModel: (id: string) => editor.ITextModel | undefined
  }
}

let provider: () => Promise<EditorRuntime> = async () => {
  const [{ loadMonaco }, { createMonacoModels }] = await Promise.all([
    import('./monaco'),
    import('./monaco-models'),
  ])
  const monaco = await loadMonaco()
  return { monaco, models: createMonacoModels(monaco) }
}
let cached: Promise<EditorRuntime> | undefined

export function getRuntime(): Promise<EditorRuntime> {
  cached ??= provider()
  return cached
}

/** For tests: use a stand-in for Monaco. */
export function setRuntimeProvider(next: () => Promise<EditorRuntime>): void {
  provider = next
  cached = undefined
}
