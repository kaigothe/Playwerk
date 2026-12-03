import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { contentSecurityPolicy, EMPTY_STYLE_HASH } from './csp'

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(';').map((part) => {
      const [name = '', ...sources] = part.trim().split(/\s+/)
      return [name, sources]
    }),
  )
}

describe('contentSecurityPolicy', () => {
  const production = directives(contentSecurityPolicy('production'))

  it('denies everything not listed', () => {
    expect(production.get('default-src')).toEqual(["'none'"])
  })

  it('only runs the app’s own scripts in production', () => {
    expect(production.get('script-src')).toEqual(["'self'"])
  })

  it('allows no inline scripts, and no inline style elements, in production', () => {
    expect(production.get('script-src')).not.toContain("'unsafe-inline'")
    // Only the empty <style> element, by its hash; no element with content.
    expect(production.get('style-src')).toEqual(["'self'", EMPTY_STYLE_HASH])
    expect(production.has('style-src-elem')).toBe(false)
  })

  it('has exactly one inline exception in production: style attributes, for Monaco', () => {
    const inline = [...production].filter(([, sources]) => sources.includes("'unsafe-inline'"))
    expect(inline).toEqual([['style-src-attr', ["'unsafe-inline'"]]])
  })

  it('never allows eval', () => {
    for (const mode of ['production', 'development'] as const) {
      expect(contentSecurityPolicy(mode)).not.toContain('unsafe-eval')
    }
  })

  it('blocks plugins, base-tag hijacking and form posts', () => {
    expect(production.get('object-src')).toEqual(["'none'"])
    expect(production.get('base-uri')).toEqual(["'none'"])
    expect(production.get('form-action')).toEqual(["'none'"])
  })

  it('allows no remote origins in production', () => {
    expect(contentSecurityPolicy('production')).not.toMatch(/https?:|wss?:/)
  })

  it('the style hash is the hash of the empty string', () => {
    const hash = createHash('sha256').update('').digest('base64')
    expect(EMPTY_STYLE_HASH).toBe(`'sha256-${hash}'`)
  })
})
