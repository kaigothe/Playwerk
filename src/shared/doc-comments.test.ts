import { describe, expect, it } from 'vitest'
import { docCommentLines, parseDocComments } from './doc-comments'

describe('parseDocComments', () => {
  it('attaches consecutive #| lines to the key that follows', () => {
    const blocks = parseDocComments(
      [
        '#| The port of the web server.',
        '#| Use `8080` behind the proxy.',
        'web_port: 80',
        'other: 1',
      ].join('\n'),
    )
    expect(blocks).toEqual([
      {
        key: 'web_port',
        keyLine: 3,
        startLine: 1,
        endLine: 2,
        lines: ['The port of the web server.', 'Use `8080` behind the proxy.'],
        markdown: 'The port of the web server.\nUse `8080` behind the proxy.',
      },
    ])
  })

  it('ends a block at an empty line or a plain comment: it then belongs to nothing', () => {
    expect(parseDocComments('#| lost\n\nkey: 1\n')).toEqual([])
    expect(parseDocComments('#| lost\n# plain comment\nkey: 1\n')).toEqual([])
    // Only the lines right above the key count.
    const blocks = parseDocComments('#| first\n\n#| second\nkey: 1\n')
    expect(blocks.map((block) => block.markdown)).toEqual(['second'])
  })

  it('keeps the indentation free, and takes keys of nested maps and list items', () => {
    const text = [
      'app:',
      '  #| Where it listens.',
      '  port: 80',
      '  items:',
      '    #| The name.',
      '    - name: one',
    ].join('\n')
    expect(parseDocComments(text).map((block) => [block.key, block.keyLine])).toEqual([
      ['port', 3],
      ['name', 6],
    ])
  })

  it('reads quoted keys, and keys with dots and dashes', () => {
    const text = '#| a\n"quoted key": 1\n#| b\ndotted.name-x: 2\n'
    expect(parseDocComments(text).map((block) => block.key)).toEqual([
      'quoted key',
      'dotted.name-x',
    ])
  })

  it('leaves out a block above something that is no key', () => {
    expect(parseDocComments('#| a\n- just a list item\n')).toEqual([])
    expect(parseDocComments('#| a\nplain text\n')).toEqual([])
    expect(parseDocComments('#| a')).toEqual([])
  })

  it('keeps Markdown as written: lists, code, links, empty lines in the block', () => {
    const text = [
      '#| # Title',
      '#|',
      '#| - one',
      '#| - two',
      '#| [docs](https://example.com)',
      'key: 1',
    ].join('\n')
    expect(parseDocComments(text)[0]!.lines).toEqual([
      '# Title',
      '',
      '- one',
      '- two',
      '[docs](https://example.com)',
    ])
  })

  it('ignores a block with no text, and works with Windows line ends', () => {
    expect(parseDocComments('#|\nkey: 1\n')).toEqual([])
    expect(parseDocComments('#| a\r\nkey: 1\r\n')[0]).toMatchObject({ key: 'key', markdown: 'a' })
  })

  it('does not take #| inside a value or a string for documentation', () => {
    expect(parseDocComments('text: "see #| here"\nkey: 1\n')).toEqual([])
    expect(parseDocComments('block: |\n  line\n  not#|comment\nkey: 1\n')).toEqual([])
  })

  it('finds several blocks in one file', () => {
    expect(parseDocComments('#| a\nx: 1\n#| b\ny: 2\n').map((block) => block.key)).toEqual([
      'x',
      'y',
    ])
  })
})

describe('docCommentLines', () => {
  it('lists the lines that hold documentation, attached or not', () => {
    expect(docCommentLines('#| a\n#| b\nkey: 1\n# plain\n  #| lost\n\n')).toEqual([1, 2, 5])
  })
})
