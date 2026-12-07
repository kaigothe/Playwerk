import { describe, expect, it } from 'vitest'
import { styleDocLines } from './doc-markdown-style'

/** The styled pieces of a text as `class:text`, to read the test without column numbers. */
function pieces(text: string): string[] {
  const lines = text.split('\n')
  return styleDocLines(text).map(
    (r) => `${r.className}:${lines[r.line - 1]!.slice(r.startColumn - 1, r.endColumn - 1)}`,
  )
}

describe('styleDocLines', () => {
  it('ignores lines that are no documentation', () => {
    expect(pieces('# heading\nkey: **x**\n')).toEqual([])
  })

  it('styles the sign of a heading and the heading text', () => {
    expect(pieces('#| # An h1 header')).toEqual([
      'pw-md-s1:# An h1 header',
      'pw-md-marker:#',
      'pw-md-h1:An h1 header',
    ])
    expect(pieces('#|## Second\n#| ##### Deep')).toEqual([
      'pw-md-s2:## Second',
      'pw-md-marker:##',
      'pw-md-h2:Second',
      'pw-md-s3:##### Deep',
      'pw-md-marker:#####',
      'pw-md-h3:Deep',
    ])
  })

  it('styles list signs, quotes and rules', () => {
    expect(pieces('#|  * this one\n#| 1. first\n#| > quoted\n#| ---')).toEqual([
      'pw-md-marker:*',
      'pw-md-marker:1.',
      'pw-md-marker:>',
      'pw-md-marker:---',
    ])
  })

  it('styles bold, italic, code and links with their signs', () => {
    expect(pieces('#| *Italic*, **bold**, and `mono`. [doc](https://example.org)')).toEqual([
      'pw-md-marker:`',
      'pw-md-code:mono',
      'pw-md-marker:`',
      'pw-md-marker:**',
      'pw-md-bold:bold',
      'pw-md-marker:**',
      'pw-md-marker:*',
      'pw-md-italic:Italic',
      'pw-md-marker:*',
      'pw-md-marker:[',
      'pw-md-link:doc',
      'pw-md-marker:](https://example.org)',
    ])
  })

  it('does not take inside of code, or the underscores of a name, for emphasis', () => {
    expect(pieces('#| `a *b* c` and web_port_x')).toEqual([
      'pw-md-marker:`',
      'pw-md-code:a *b* c',
      'pw-md-marker:`',
    ])
  })

  it('sets the lines of a code fence apart, until the fence is closed or the block ends', () => {
    expect(pieces('#| ```\n#| a *b*\n#| ```\n#| *c*')).toEqual([
      'pw-md-marker:```',
      'pw-md-code:a *b*',
      'pw-md-marker:```',
      'pw-md-marker:*',
      'pw-md-italic:c',
      'pw-md-marker:*',
    ])
    // An unclosed fence does not run into the next block.
    expect(pieces('#| ```\n#| x\nkey: 1\n#| *c*')).toContain('pw-md-italic:c')
  })

  it('counts columns from the text after #| and one space, with indentation in front', () => {
    const marker = styleDocLines('    #| # Title').find((r) => r.className === 'pw-md-marker')
    expect(marker).toMatchObject({ line: 1, startColumn: 8, endColumn: 9 })
  })
})
