/*
 * The terminal on a server (M3-02): what the window and the main process say to each other.
 * The window never sees a password; it sees where a value came from and which key is asked about.
 */

export type ConnectionOrigin = 'inventory' | 'ssh-config' | 'default'

/** The connection data of a host, as the main process merged it (no secrets). */
export interface ConnectionSummary {
  name: string
  host: string
  port: number
  user: string
  identityFiles: string[]
  proxyJump: string[]
  hasPassword: boolean
  origin: {
    host: ConnectionOrigin
    port: ConnectionOrigin
    user: ConnectionOrigin
    identityFiles: ConnectionOrigin
    proxyJump: ConnectionOrigin
  }
  /** Parts of `ansible_ssh_common_args` that Playwerk does not evaluate. */
  unsupported: string[]
}

export type TerminalPrompt =
  | { kind: 'host-key'; host: string; port: number; keyType: string; fingerprint: string }
  | { kind: 'passphrase'; keyFile: string; retry: boolean; canRemember: boolean }

export type TerminalErrorCode =
  | 'no-inventory'
  | 'no-ansible'
  | 'vault-locked'
  | 'inventory-failed'
  | 'host-key-changed'
  | 'host-key-revoked'
  | 'host-key-rejected'
  | 'host-key-ca'
  | 'auth-failed'
  | 'connect-failed'
  | 'failed'

export type TerminalEvent =
  | { type: 'prompt'; promptId: string; prompt: TerminalPrompt }
  | { type: 'ready'; id: string; connection: ConnectionSummary; recording: boolean }
  | { type: 'data'; data: string }
  | { type: 'closed' }
  | { type: 'error'; code: TerminalErrorCode; message: string }

export type ConnectionResult =
  | { status: 'ok'; connection: ConnectionSummary }
  | { status: 'no-inventory' | 'no-ansible' | 'vault-locked' }
  | { status: 'failed'; message: string }

/** The command run on the server: zsh as a login shell when it is there, else the standard shell. */
export const SHELL_COMMAND =
  'if command -v zsh >/dev/null 2>&1; then exec zsh -l; else printf "\\r\\n[Playwerk] zsh is not installed here; using the standard shell.\\r\\n"; exec "${SHELL:-/bin/sh}" -l; fi'

/** The groups the window explains in words (`terminal.error.<kind>`). */
export function classifyTerminalError(
  code: TerminalErrorCode,
): 'vault' | 'inventory' | 'hostKey' | 'auth' | 'connect' | 'failed' {
  switch (code) {
    case 'vault-locked':
      return 'vault'
    case 'no-inventory':
    case 'no-ansible':
    case 'inventory-failed':
      return 'inventory'
    case 'host-key-changed':
    case 'host-key-revoked':
    case 'host-key-rejected':
    case 'host-key-ca':
      return 'hostKey'
    case 'auth-failed':
      return 'auth'
    case 'connect-failed':
      return 'connect'
    default:
      return 'failed'
  }
}
