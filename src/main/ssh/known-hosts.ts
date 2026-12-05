import { createHash, createHmac } from 'node:crypto'

/*
 * Host-key check against OpenSSH's `known_hosts`, which ssh2 does not read. Understands plain
 * and hashed names, `[host]:port`, `*` and `?` patterns, `!` negation and `@revoked`;
 * `@cert-authority` lines are reported, not honoured.
 */

export interface KnownHostEntry {
  /** Name patterns (plain or one hashed `|1|salt|hash`). */
  hosts: string[]
  type: string
  /** Base64 of the public key blob. */
  key: string
  marker?: 'revoked' | 'cert-authority'
}

export type HostKeyVerdict =
  /** The same key is listed for this host. */
  | { status: 'trusted' }
  /** Nothing is listed for this host (with this key type). */
  | { status: 'unknown' }
  /** A different key is listed for this host: refuse. */
  | { status: 'changed'; known: string[] }
  /** The key is marked `@revoked`. */
  | { status: 'revoked' }
  /** Only a certificate authority covers the host, which is not supported. */
  | { status: 'unsupported-ca' }

export function parseKnownHosts(text: string): KnownHostEntry[] {
  const entries: KnownHostEntry[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(/\s+/)
    let marker: KnownHostEntry['marker']
    if (parts[0] === '@revoked' || parts[0] === '@cert-authority') {
      marker = parts[0] === '@revoked' ? 'revoked' : 'cert-authority'
      parts.shift()
    }
    const [hosts, type, key] = parts
    if (!hosts || !type || !key) continue
    entries.push({ hosts: hosts.split(','), type, key, ...(marker && { marker }) })
  }
  return entries
}

/** The name OpenSSH looks up: the host alone on port 22, otherwise `[host]:port`. */
export const lookupName = (host: string, port: number) => (port === 22 ? host : `[${host}]:${port}`)

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

function hashedMatches(pattern: string, name: string): boolean {
  const [, version, salt, hash] = pattern.split('|')
  if (version !== '1' || !salt || !hash) return false
  const computed = createHmac('sha1', Buffer.from(salt, 'base64')).update(name).digest('base64')
  return computed === hash
}

/** Whether the entry's name list covers `name`: a `!` pattern that matches excludes it. */
export function entryCovers(entry: KnownHostEntry, name: string): boolean {
  let covered = false
  for (const pattern of entry.hosts) {
    if (pattern.startsWith('|')) {
      if (hashedMatches(pattern, name)) covered = true
    } else if (pattern.startsWith('!')) {
      if (globToRegExp(pattern.slice(1)).test(name)) return false
    } else if (globToRegExp(pattern).test(name)) {
      covered = true
    }
  }
  return covered
}

/** `SHA256:…`, as `ssh-keygen -l` prints it. */
export function fingerprint(keyBase64: string): string {
  const digest = createHash('sha256').update(Buffer.from(keyBase64, 'base64')).digest('base64')
  return `SHA256:${digest.replace(/=+$/, '')}`
}

export function verifyHostKey(
  entries: KnownHostEntry[],
  host: string,
  port: number,
  type: string,
  keyBase64: string,
): HostKeyVerdict {
  const name = lookupName(host, port)
  const covering = entries.filter((entry) => entryCovers(entry, name))
  if (covering.some((e) => e.marker === 'revoked' && e.key === keyBase64))
    return { status: 'revoked' }
  const direct = covering.filter((e) => !e.marker)
  if (direct.some((e) => e.type === type && e.key === keyBase64)) return { status: 'trusted' }
  // Another key of the same type for the host means it changed; another type alone is only new.
  const sameType = direct.filter((e) => e.type === type)
  if (sameType.length > 0)
    return { status: 'changed', known: sameType.map((e) => fingerprint(e.key)) }
  if (direct.length > 0) return { status: 'unknown' }
  if (covering.some((e) => e.marker === 'cert-authority')) return { status: 'unsupported-ca' }
  return { status: 'unknown' }
}

/** The line to append to `known_hosts` once the user confirmed the key. */
export const knownHostsLine = (host: string, port: number, type: string, keyBase64: string) =>
  `${lookupName(host, port)} ${type} ${keyBase64}\n`
