import { describe, expect, it } from 'vitest'
import { contentSecurityPolicy } from './csp'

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

  it('allows no inline scripts or styles in production', () => {
    expect(contentSecurityPolicy('production')).not.toContain('unsafe-inline')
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
})
