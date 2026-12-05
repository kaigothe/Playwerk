import { describe, expect, it } from 'vitest'
import { appliesMarkdown } from './applies-hover'

const t = (key: string, options?: Record<string, unknown>) =>
  `${key}${options?.count !== undefined ? `(${String(options.count)})` : ''}`

describe('the hover on a variable of a vars file', () => {
  it('lists the hosts where it wins and where it is covered', () => {
    expect(
      appliesMarkdown({ status: 'ok', effective: ['a', 'b'], covered: ['c'], truncated: false }, t),
    ).toBe('**editor.appliesEffective(2)** `a`, `b`\n\n**editor.appliesCovered(1)** `c`')
  })

  it('cuts a long list, never lets a host name act as Markdown, and says when it is incomplete', () => {
    const hosts = Array.from({ length: 15 }, (_, i) => `h${i}`)
    const text = appliesMarkdown(
      { status: 'ok', effective: ['x`**bad**'], covered: hosts, truncated: true },
      t,
    )!
    expect(text).toContain('`x**bad**`')
    expect(text).toContain('`h11` editor.appliesMore(3)')
    expect(text).not.toContain('`h12`')
    expect(text).toContain('editor.appliesTruncated')
  })

  it('says so when no host is affected, and is silent without an answer', () => {
    expect(appliesMarkdown({ status: 'ok', effective: [], covered: [], truncated: false }, t)).toBe(
      'editor.appliesNone',
    )
    expect(appliesMarkdown({ status: 'none' }, t)).toBeUndefined()
  })
})
