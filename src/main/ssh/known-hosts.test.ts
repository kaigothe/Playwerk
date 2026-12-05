import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { fingerprint, knownHostsLine, parseKnownHosts, verifyHostKey } from './known-hosts'

const KEY_A = Buffer.from('key-a').toString('base64')
const KEY_B = Buffer.from('key-b').toString('base64')

describe('known_hosts', () => {
  it('trusts a listed key, finds an unknown host, refuses a changed key', () => {
    const entries = parseKnownHosts(`# comment\nweb1,10.0.0.1 ssh-ed25519 ${KEY_A}\n`)
    expect(verifyHostKey(entries, 'web1', 22, 'ssh-ed25519', KEY_A)).toEqual({ status: 'trusted' })
    expect(verifyHostKey(entries, '10.0.0.1', 22, 'ssh-ed25519', KEY_A).status).toBe('trusted')
    expect(verifyHostKey(entries, 'web2', 22, 'ssh-ed25519', KEY_A)).toEqual({ status: 'unknown' })
    const changed = verifyHostKey(entries, 'web1', 22, 'ssh-ed25519', KEY_B)
    expect(changed).toEqual({ status: 'changed', known: [fingerprint(KEY_A)] })
  })

  it('treats another key type as new, not as changed', () => {
    const entries = parseKnownHosts(`web1 ssh-rsa ${KEY_A}\n`)
    expect(verifyHostKey(entries, 'web1', 22, 'ssh-ed25519', KEY_B)).toEqual({ status: 'unknown' })
  })

  it('looks up [host]:port for other ports', () => {
    const entries = parseKnownHosts(`[web1]:2222 ssh-ed25519 ${KEY_A}\nweb1 ssh-ed25519 ${KEY_B}\n`)
    expect(verifyHostKey(entries, 'web1', 2222, 'ssh-ed25519', KEY_A).status).toBe('trusted')
    expect(verifyHostKey(entries, 'web1', 22, 'ssh-ed25519', KEY_A).status).toBe('changed')
    expect(knownHostsLine('web1', 2222, 'ssh-ed25519', KEY_A)).toBe(
      `[web1]:2222 ssh-ed25519 ${KEY_A}\n`,
    )
  })

  it('understands wildcards and negation', () => {
    const entries = parseKnownHosts(`*.example.org,!bad.example.org ssh-ed25519 ${KEY_A}\n`)
    expect(verifyHostKey(entries, 'web.example.org', 22, 'ssh-ed25519', KEY_A).status).toBe(
      'trusted',
    )
    expect(verifyHostKey(entries, 'bad.example.org', 22, 'ssh-ed25519', KEY_A).status).toBe(
      'unknown',
    )
  })

  it('understands hashed names, with a port too', () => {
    const salt = Buffer.from('salty-salt-12345678').toString('base64')
    const hashOf = (name: string) =>
      createHmac('sha1', Buffer.from(salt, 'base64')).update(name).digest('base64')
    const entries = parseKnownHosts(
      `|1|${salt}|${hashOf('web1')} ssh-ed25519 ${KEY_A}\n|1|${salt}|${hashOf('[web1]:2200')} ssh-ed25519 ${KEY_B}\n`,
    )
    expect(verifyHostKey(entries, 'web1', 22, 'ssh-ed25519', KEY_A).status).toBe('trusted')
    expect(verifyHostKey(entries, 'web1', 2200, 'ssh-ed25519', KEY_B).status).toBe('trusted')
    expect(verifyHostKey(entries, 'web2', 22, 'ssh-ed25519', KEY_A).status).toBe('unknown')
  })

  it('refuses a revoked key and reports a certificate authority as unsupported', () => {
    const revoked = parseKnownHosts(`@revoked web1 ssh-ed25519 ${KEY_A}\n`)
    expect(verifyHostKey(revoked, 'web1', 22, 'ssh-ed25519', KEY_A).status).toBe('revoked')
    const ca = parseKnownHosts(`@cert-authority *.example.org ssh-ed25519 ${KEY_A}\n`)
    expect(verifyHostKey(ca, 'web.example.org', 22, 'ssh-ed25519', KEY_B).status).toBe(
      'unsupported-ca',
    )
  })

  it('prints fingerprints like ssh-keygen (SHA256, no padding)', () => {
    expect(fingerprint(KEY_A)).toMatch(/^SHA256:[A-Za-z0-9+/]+$/)
  })
})
