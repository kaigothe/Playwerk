import { describe, expect, it } from 'vitest'
import { isAllowedExternalUrl, isAppUrl } from './urls'

describe('isAppUrl', () => {
  const built = { rendererFileUrl: 'file:///Applications/Playwerk.app/out/renderer/index.html' }
  const dev = { ...built, devServerUrl: 'http://localhost:5173/' }

  it('accepts the built index.html, with or without hash and query', () => {
    expect(isAppUrl('file:///Applications/Playwerk.app/out/renderer/index.html', built)).toBe(true)
    expect(isAppUrl('file:///Applications/Playwerk.app/out/renderer/index.html#/x', built)).toBe(
      true,
    )
  })

  it.each([
    'file:///etc/passwd',
    'file:///Applications/Playwerk.app/out/renderer/other.html',
    'https://example.com/',
    'http://localhost:5173/',
    'javascript:alert(1)',
    'not a url',
  ])('rejects %s for the built app', (url) => {
    expect(isAppUrl(url, built)).toBe(false)
  })

  it('accepts any page of the dev server, but no other origin', () => {
    expect(isAppUrl('http://localhost:5173/src/main.tsx', dev)).toBe(true)
    expect(isAppUrl('http://localhost:5174/', dev)).toBe(false)
    expect(isAppUrl('http://evil.localhost:5173/', dev)).toBe(false)
    expect(isAppUrl('file:///Applications/Playwerk.app/out/renderer/index.html', dev)).toBe(false)
  })
})

describe('isAllowedExternalUrl', () => {
  it('allows https links', () => {
    expect(isAllowedExternalUrl('https://docs.ansible.com/')).toBe(true)
  })

  it.each([
    'http://docs.ansible.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'smb://server/share',
    'https://user:pass@example.com/',
    'nonsense',
  ])('blocks %s', (url) => {
    expect(isAllowedExternalUrl(url)).toBe(false)
  })
})
