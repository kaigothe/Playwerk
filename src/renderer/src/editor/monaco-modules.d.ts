/*
 * Monaco is imported by file path through the `monaco-esm` alias (see electron.vite.config.ts).
 * These declarations give those imports their types.
 */
declare module 'monaco-esm/editor/editor.api.js' {
  export * from 'monaco-editor'
}
declare module 'monaco-esm/editor/editor.worker.js?worker' {
  const WorkerConstructor: { new (): Worker }
  export default WorkerConstructor
}
/** Everything else under the alias is imported for its side effects only. */
declare module 'monaco-esm/*'
