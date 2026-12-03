import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { EditorDiagnostic } from '@shared/lsp'
import { useLspStore } from '@renderer/stores/lsp-store'
import { LspStatusLine } from './lsp-status-line'

const finding = (severity: EditorDiagnostic['severity']): EditorDiagnostic => ({
  line: 1,
  column: 1,
  endLine: 1,
  endColumn: 2,
  severity,
  message: 'm',
  source: 's',
})

beforeEach(() => useLspStore.getState().reset())

describe('LspStatusLine', () => {
  it.each([
    ['stopped', 'Sprachserver: aus'],
    ['ready', 'Sprachserver: bereit'],
    ['failed', 'Sprachserver: nicht verfügbar'],
  ] as const)('says %s', (state, text) => {
    useLspStore.setState({ status: { state } })
    render(<LspStatusLine path="a.yml" />)
    expect(screen.getByTestId('lsp-status')).toHaveTextContent(text)
    expect(screen.getByTestId('lsp-status')).toHaveAttribute('data-state', state)
  })

  it('shows a loading animation while the server starts, also after a crash', () => {
    useLspStore.setState({ status: { state: 'starting' } })
    const { unmount } = render(<LspStatusLine path="a.yml" />)
    expect(screen.getByTestId('lsp-busy')).toHaveTextContent('startet')
    unmount()

    useLspStore.setState({ status: { state: 'restarting', reason: 'exit code 3' } })
    render(<LspStatusLine path="a.yml" />)
    expect(screen.getByTestId('lsp-busy')).toHaveTextContent('startet neu')
    expect(screen.getByTestId('lsp-status')).toHaveAttribute('title', 'Letzter Grund: exit code 3')
  })

  it('counts the errors and warnings of this file only', () => {
    useLspStore.setState({
      status: { state: 'ready' },
      diagnostics: {
        'a.yml': [finding('error'), finding('error'), finding('warning'), finding('info')],
        'b.yml': [finding('error')],
      },
    })
    render(<LspStatusLine path="a.yml" />)
    expect(screen.getByTestId('editor-problems')).toHaveTextContent('2 Fehler, 1 Warnungen')
  })

  it('says nothing about problems for a clean file, or one with only hints', () => {
    useLspStore.setState({
      status: { state: 'ready' },
      diagnostics: { 'a.yml': [finding('hint')] },
    })
    render(<LspStatusLine path="a.yml" />)
    expect(screen.queryByTestId('editor-problems')).not.toBeInTheDocument()
  })
})
