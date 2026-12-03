import { describe, expect, it } from 'vitest'
import {
  convertCompletion,
  convertDefinition,
  convertDiagnostics,
  convertHover,
  escapeMarkdown,
  fromLspRange,
  toLspPosition,
} from './convert'

describe('positions', () => {
  it('counts from 1 in the window and from 0 in the protocol', () => {
    expect(toLspPosition(1, 1)).toEqual({ line: 0, character: 0 })
    expect(toLspPosition(12, 5)).toEqual({ line: 11, character: 4 })
    expect(
      fromLspRange({ start: { line: 11, character: 4 }, end: { line: 11, character: 9 } }),
    ).toEqual({
      line: 12,
      column: 5,
      endLine: 12,
      endColumn: 10,
    })
  })

  it('never goes below zero', () => {
    expect(toLspPosition(0, 0)).toEqual({ line: 0, character: 0 })
  })
})

describe('convertHover', () => {
  it.each([
    ['a string', { contents: 'Plain *text*' }, 'Plain *text*'],
    ['markdown content', { contents: { kind: 'markdown', value: '**bold**' } }, '**bold**'],
    [
      'a marked string with a language',
      { contents: { language: 'yaml', value: 'a: 1' } },
      '```yaml\na: 1\n```',
    ],
    [
      'a list of both',
      { contents: ['one', { language: 'yaml', value: 'x' }] },
      'one\n\n```yaml\nx\n```',
    ],
  ])('reads %s', (_name, result, markdown) => {
    expect(convertHover(result)).toEqual({ markdown })
  })

  it('does not read plain text as Markdown', () => {
    expect(
      convertHover({ contents: { kind: 'plaintext', value: 'a_b *c* [d](e)' } })?.markdown,
    ).toBe('a\\_b \\*c\\* \\[d\\]\\(e\\)')
  })

  it('carries the range, 1-based', () => {
    expect(
      convertHover({
        contents: 'x',
        range: { start: { line: 4, character: 6 }, end: { line: 4, character: 24 } },
      })?.range,
    ).toEqual({ line: 5, column: 7, endLine: 5, endColumn: 25 })
  })

  it.each([null, undefined, 5, {}, { contents: '' }, { contents: '   \n' }, { contents: [] }])(
    'has nothing to show for %j',
    (result) => {
      expect(convertHover(result)).toBeNull()
    },
  )
})

describe('escapeMarkdown', () => {
  it('escapes what Markdown would act on', () => {
    expect(escapeMarkdown('# a_b *c* `d` <e>')).toBe('\\# a\\_b \\*c\\* \\`d\\` \\<e\\>')
  })
})

describe('convertCompletion', () => {
  it('converts an item with an edit, a snippet and documentation', () => {
    const result = convertCompletion([
      {
        label: 'ansible.builtin.copy',
        kind: 9,
        detail: 'Copy files',
        documentation: { kind: 'markdown', value: 'Copies *files*' },
        textEdit: {
          newText: 'ansible.builtin.copy:\n  src: ${1:src}',
          range: { start: { line: 4, character: 6 }, end: { line: 4, character: 10 } },
        },
        insertTextFormat: 2,
        sortText: '1',
      },
    ])
    expect(result).toEqual({
      isIncomplete: false,
      items: [
        {
          label: 'ansible.builtin.copy',
          kind: 'module',
          detail: 'Copy files',
          documentation: 'Copies *files*',
          insertText: 'ansible.builtin.copy:\n  src: ${1:src}',
          isSnippet: true,
          range: { line: 5, column: 7, endLine: 5, endColumn: 11 },
          sortText: '1',
        },
      ],
    })
  })

  it.each([
    [3, 'property'],
    [5, 'property'],
    [6, 'variable'],
    [12, 'value'],
    [14, 'keyword'],
    [15, 'snippet'],
    [999, 'text'],
  ])('maps the protocol kind %i to %s', (kind, expected) => {
    expect(convertCompletion([{ label: 'x', kind }]).items[0]!.kind).toBe(expected)
  })

  it('falls back to insertText, then to the label, and reads a label object', () => {
    const { items } = convertCompletion([
      { label: 'a', insertText: 'a_text' },
      { label: { label: 'b' } },
    ])
    expect(items.map((item) => [item.label, item.insertText])).toEqual([
      ['a', 'a_text'],
      ['b', 'b'],
    ])
  })

  it('accepts a completion list object and keeps its "incomplete" flag', () => {
    expect(convertCompletion({ isIncomplete: true, items: [{ label: 'x' }] })).toMatchObject({
      isIncomplete: true,
      items: [{ label: 'x' }],
    })
  })

  it("keeps the best 300 of a very long list, ordered by the server's rank, and says there is more", () => {
    const many = Array.from({ length: 3865 }, (_, i) => ({
      label: `m${i}`,
      sortText: String(i).padStart(5, '0'),
    }))
    const result = convertCompletion([...many].reverse())
    expect(result.items).toHaveLength(300)
    expect(result.items[0]!.label).toBe('m0')
    expect(result.items[299]!.label).toBe('m299')
    expect(result.isIncomplete).toBe(true)
  })

  it.each([null, undefined, [], {}])('is empty for %j', (value) => {
    expect(convertCompletion(value)).toEqual({ items: [], isIncomplete: false })
  })
})

describe('convertDefinition', () => {
  const toPath = (uri: string) =>
    uri.startsWith('file:///p/') ? uri.slice('file:///p/'.length) : undefined
  const at = (line: number, character: number) => ({
    start: { line, character },
    end: { line, character: character + 1 },
  })

  it('converts locations and location links, 1-based', () => {
    expect(
      convertDefinition(
        [
          { uri: 'file:///p/roles/web/tasks/main.yml', range: at(9, 2) },
          {
            targetUri: 'file:///p/vars.yml',
            targetSelectionRange: at(0, 0),
            targetRange: at(0, 0),
          },
        ],
        toPath,
      ),
    ).toEqual([
      { path: 'roles/web/tasks/main.yml', line: 10, column: 3 },
      { path: 'vars.yml', line: 1, column: 1 },
    ])
  })

  it('accepts a single location, and none', () => {
    expect(convertDefinition({ uri: 'file:///p/a.yml', range: at(0, 0) }, toPath)).toHaveLength(1)
    expect(convertDefinition(null, toPath)).toEqual([])
    expect(convertDefinition(undefined, toPath)).toEqual([])
  })

  it('leaves out places outside the project', () => {
    expect(
      convertDefinition(
        [
          { uri: 'file:///opt/homebrew/ansible/modules/copy.py', range: at(0, 0) },
          { uri: 'https://x', range: at(0, 0) },
        ],
        toPath,
      ),
    ).toEqual([])
  })
})

describe('convertDiagnostics', () => {
  it('converts severity, range, source and code', () => {
    expect(
      convertDiagnostics([
        {
          range: { start: { line: 3, character: 6 }, end: { line: 3, character: 20 } },
          severity: 2,
          message: 'File permissions unset or incorrect.',
          source: 'ansible-lint',
          code: 'risky-file-permissions',
        },
      ]),
    ).toEqual([
      {
        line: 4,
        column: 7,
        endLine: 4,
        endColumn: 21,
        severity: 'warning',
        message: 'File permissions unset or incorrect.',
        source: 'ansible-lint',
        code: 'risky-file-permissions',
      },
    ])
  })

  it.each([
    [1, 'error'],
    [2, 'warning'],
    [3, 'info'],
    [4, 'hint'],
    [undefined, 'error'],
  ])('maps severity %s to %s', (severity, expected) => {
    const [diagnostic] = convertDiagnostics([
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
        severity,
        message: 'm',
      },
    ])
    expect(diagnostic!.severity).toBe(expected)
  })

  it('reads a code that is a number or an object with a value, and names a missing source', () => {
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
    const [a, b] = convertDiagnostics([
      { range, message: 'm', code: 42 },
      { range, message: 'm', code: { value: 'x[y]', target: 'https://…' } },
    ])
    expect(a).toMatchObject({ code: '42', source: 'Language server' })
    expect(b).toMatchObject({ code: 'x[y]' })
  })
})
