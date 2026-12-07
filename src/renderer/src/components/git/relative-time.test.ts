import { describe, expect, it } from 'vitest'
import { relativeTime } from './relative-time'

const now = Date.parse('2026-12-07T12:00:00Z')

describe('relativeTime', () => {
  it('uses the largest fitting unit, in the given language', () => {
    expect(relativeTime('2026-12-07T09:00:00Z', now, 'de')).toBe('vor 3 Stunden')
    expect(relativeTime('2026-12-07T09:00:00Z', now, 'en')).toBe('3 hours ago')
    expect(relativeTime('2026-12-04T12:00:00Z', now, 'en')).toBe('3 days ago')
    expect(relativeTime('2026-12-07T11:59:30Z', now, 'en')).toBe('now')
    expect(relativeTime('2025-12-07T12:00:00Z', now, 'en')).toBe('last year')
  })
})
