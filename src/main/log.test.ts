import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSecrets, log, maskSecrets, REDACTED, registerSecret } from './log'

describe('maskSecrets', () => {
  afterEach(() => clearSecrets())

  it('replaces every occurrence of a registered secret', () => {
    registerSecret('hunter2')
    expect(maskSecrets('pass=hunter2, again hunter2')).toBe(`pass=${REDACTED}, again ${REDACTED}`)
  })

  it('masks the longer of two overlapping secrets completely', () => {
    registerSecret('abc')
    registerSecret('abcdef')
    expect(maskSecrets('x abcdef y')).toBe(`x ${REDACTED} y`)
  })

  it('ignores empty and whitespace-only values', () => {
    registerSecret('   ')
    expect(maskSecrets('nothing to hide')).toBe('nothing to hide')
  })

  it('forgets secrets after clearSecrets', () => {
    registerSecret('hunter2')
    clearSecrets()
    expect(maskSecrets('hunter2')).toBe('hunter2')
  })
})

describe('log', () => {
  afterEach(() => {
    clearSecrets()
    vi.restoreAllMocks()
  })

  it('masks secrets in messages, objects and error stacks', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    registerSecret('s3cr3t')

    log.error('failed with', { password: 's3cr3t' }, new Error('bad s3cr3t'))

    const line = String(spy.mock.calls[0]?.[0])
    expect(line).not.toContain('s3cr3t')
    expect(line).toContain(REDACTED)
  })
})
