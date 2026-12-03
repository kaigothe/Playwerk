import type { ConnectionFailure } from '@shared/inventory'

/*
 * Ansible reports a failed connection as text. The texts differ a little between versions and
 * connection plugins, so the patterns below are the typical words; the original message is always
 * kept and shown next to the explanation, and what is not recognised is "unreachable" or "unknown",
 * never a wrong, specific cause. The order matters: the first match wins.
 */
const PATTERNS: Array<[ConnectionFailure, RegExp]> = [
  [
    'host-key-changed',
    /REMOTE HOST IDENTIFICATION HAS CHANGED|host key for .{1,200} has changed|Offending (?:ECDSA|RSA|ED25519|DSA) key/i,
  ],
  [
    'host-key-unknown',
    /Host key verification failed|No (?:ECDSA|RSA|ED25519) host key is known|authenticity of host|host key .{0,40}(?:not known|unknown)/i,
  ],
  [
    'become',
    /Missing sudo password|sudo: a password is required|Incorrect sudo password|Incorrect su password|Timeout \(\d+s\) waiting for privilege escalation prompt|Missing become password|become.{0,40}(?:fail|not allowed)|is not in the sudoers file|su: Authentication failure/i,
  ],
  [
    'no-python',
    /interpreter .{0,200} was not found|python[0-9.]*:? (?:command )?not found|No such file or directory.{0,100}python|Failed to find (?:a )?(?:suitable )?python|module interpreter|not found.{0,60}python/i,
  ],
  [
    'auth',
    /Permission denied|Authentication failed|Too many authentication failures|Failed to authenticate|Invalid\/incorrect (?:user|password)|Access denied|no such identity|Load key .{0,200}(?:invalid|incorrect passphrase)/i,
  ],
  [
    'dns',
    /Could not resolve hostname|Name or service not known|nodename nor servname|Temporary failure in name resolution|getaddrinfo/i,
  ],
  ['refused', /Connection refused/i],
  ['timeout', /timed out|Connection timeout|No route to host|Network is unreachable|Host is down/i],
]

/** The most likely cause, from the status Ansible gave and its message. */
export function classifyFailure(
  status: 'failed' | 'unreachable' | 'skipped' | 'changed' | 'ok',
  message: string,
): ConnectionFailure {
  for (const [reason, pattern] of PATTERNS) {
    if (pattern.test(message)) return reason
  }
  return status === 'unreachable' ? 'unreachable' : 'unknown'
}

/** Ansible's message without the noise in front ("Task failed: ") and cut to a length the window can show. */
export function tidyMessage(message: string): string {
  return message
    .replace(/^Task failed:\s*/i, '')
    .trim()
    .slice(0, 2000)
}
