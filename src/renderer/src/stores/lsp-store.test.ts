import { beforeEach, describe, expect, it } from 'vitest'
import type { EditorDiagnostic } from '@shared/lsp'
import { useLspStore } from './lsp-store'

const diagnostic = (message: string): EditorDiagnostic => ({
  line: 1,
  column: 1,
  endLine: 1,
  endColumn: 2,
  severity: 'error',
  message,
  source: 's',
})

beforeEach(() => useLspStore.getState().reset())

describe('lsp-store', () => {
  it('keeps the latest status', () => {
    useLspStore
      .getState()
      .apply({ type: 'status', status: { state: 'restarting', reason: 'exit code 3' } })
    expect(useLspStore.getState().status).toEqual({ state: 'restarting', reason: 'exit code 3' })
  })

  it('keeps the findings per file, and replaces them as new ones come', () => {
    const { apply } = useLspStore.getState()
    apply({ type: 'diagnostics', path: 'a.yml', diagnostics: [diagnostic('one')] })
    apply({ type: 'diagnostics', path: 'b.yml', diagnostics: [diagnostic('two')] })
    apply({
      type: 'diagnostics',
      path: 'a.yml',
      diagnostics: [diagnostic('three'), diagnostic('four')],
    })
    expect(Object.keys(useLspStore.getState().diagnostics).sort()).toEqual(['a.yml', 'b.yml'])
    expect(useLspStore.getState().diagnostics['a.yml']!.map((d) => d.message)).toEqual([
      'three',
      'four',
    ])
  })

  it('forgets a file when it has no findings any more', () => {
    const { apply } = useLspStore.getState()
    apply({ type: 'diagnostics', path: 'a.yml', diagnostics: [diagnostic('one')] })
    apply({ type: 'diagnostics', path: 'a.yml', diagnostics: [] })
    expect(useLspStore.getState().diagnostics).toEqual({})
  })

  it('starts clean after reset', () => {
    useLspStore.getState().apply({ type: 'status', status: { state: 'ready' } })
    useLspStore
      .getState()
      .apply({ type: 'diagnostics', path: 'a.yml', diagnostics: [diagnostic('x')] })
    useLspStore.getState().reset()
    expect(useLspStore.getState()).toMatchObject({ status: { state: 'stopped' }, diagnostics: {} })
  })
})
