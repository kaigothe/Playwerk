import { describe, expect, it } from 'vitest'
import {
  markdown,
  pathOfProjectUri,
  projectUri,
  toCompletionItem,
  toHover,
  toMarkers,
} from './lsp-convert'

const severities = { Error: 8, Warning: 4, Info: 2, Hint: 1 }
const kinds = { Module: 8, Property: 9, Keyword: 17, Variable: 4, Value: 12, Snippet: 27, Text: 18 }
const around = { startLineNumber: 3, startColumn: 5, endLineNumber: 3, endColumn: 9 }

describe('toMarkers', () => {
  it('converts a finding to a Monaco marker', () => {
    expect(
      toMarkers(
        [
          {
            line: 4,
            column: 7,
            endLine: 4,
            endColumn: 12,
            severity: 'warning',
            message: 'm',
            source: 'ansible-lint',
            code: 'x[y]',
          },
        ],
        severities,
      ),
    ).toEqual([
      {
        severity: 4,
        message: 'm',
        source: 'ansible-lint',
        startLineNumber: 4,
        startColumn: 7,
        endLineNumber: 4,
        endColumn: 12,
        code: 'x[y]',
      },
    ])
  })

  it.each([
    ['error', 8],
    ['warning', 4],
    ['info', 2],
    ['hint', 1],
  ] as const)("maps %s to Monaco's number", (severity, expected) => {
    const [marker] = toMarkers(
      [{ line: 1, column: 1, endLine: 1, endColumn: 3, severity, message: 'm', source: 's' }],
      severities,
    )
    expect(marker!.severity).toBe(expected)
  })

  it('makes a finding that covers no text one character wide, so it can be seen', () => {
    const [marker] = toMarkers(
      [
        {
          line: 2,
          column: 5,
          endLine: 2,
          endColumn: 5,
          severity: 'error',
          message: 'm',
          source: 's',
        },
      ],
      severities,
    )
    expect(marker).toMatchObject({ startColumn: 5, endColumn: 6 })
  })

  it('leaves a finding over several lines as it is', () => {
    const [marker] = toMarkers(
      [
        {
          line: 2,
          column: 5,
          endLine: 4,
          endColumn: 1,
          severity: 'error',
          message: 'm',
          source: 's',
        },
      ],
      severities,
    )
    expect(marker).toMatchObject({ endLineNumber: 4, endColumn: 1 })
  })
})

describe('markdown', () => {
  it('is not trusted and does not allow HTML, so a text from a tool cannot run commands', () => {
    expect(markdown('[x](command:evil)')).toEqual({
      value: '[x](command:evil)',
      isTrusted: false,
      supportHtml: false,
    })
  })
})

describe('toHover', () => {
  it('has the text as untrusted markdown, and the range', () => {
    expect(
      toHover({ markdown: '**x**', range: { line: 1, column: 2, endLine: 1, endColumn: 4 } }),
    ).toEqual({
      contents: [{ value: '**x**', isTrusted: false, supportHtml: false }],
      range: { startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 4 },
    })
    expect(toHover({ markdown: 'x' })).not.toHaveProperty('range')
  })
})

describe('toCompletionItem', () => {
  it('converts everything the server gave', () => {
    expect(
      toCompletionItem(
        {
          label: 'mode',
          kind: 'property',
          detail: 'raw',
          documentation: 'The permissions',
          insertText: 'mode: ${1:0644}',
          isSnippet: true,
          range: { line: 3, column: 9, endLine: 3, endColumn: 12 },
          sortText: '2',
          filterText: 'mode',
        },
        kinds,
        4,
        around,
      ),
    ).toEqual({
      label: 'mode',
      kind: 9,
      insertText: 'mode: ${1:0644}',
      insertTextRules: 4,
      range: { startLineNumber: 3, startColumn: 9, endLineNumber: 3, endColumn: 12 },
      detail: 'raw',
      documentation: { value: 'The permissions', isTrusted: false, supportHtml: false },
      sortText: '2',
      filterText: 'mode',
    })
  })

  it('uses the word under the cursor when the server named no range, and is no snippet unless it says so', () => {
    const item = toCompletionItem(
      { label: 'x', kind: 'keyword', insertText: 'x', isSnippet: false },
      kinds,
      4,
      around,
    )
    expect(item.range).toEqual(around)
    expect(item).not.toHaveProperty('insertTextRules')
    expect(item.kind).toBe(17)
  })
})

describe('project URIs', () => {
  it.each([
    'site.yml',
    'roles/web/tasks/main.yml',
    'my folder/a b.yml',
    'ünï/日本語.yml',
    'a#b/c%d.yml',
  ])('round-trips %s', (path) => {
    const uri = projectUri(path)
    const parsed = new URL(uri)
    expect(
      pathOfProjectUri({ scheme: parsed.protocol.replace(':', ''), path: parsed.pathname }),
    ).toBe(path)
  })

  it('does not take another scheme for a project file', () => {
    expect(pathOfProjectUri({ scheme: 'file', path: '/etc/passwd' })).toBeUndefined()
    expect(pathOfProjectUri({ scheme: 'playwerk-tab', path: '/tab1' })).toBeUndefined()
  })
})
