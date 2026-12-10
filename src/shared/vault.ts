/*
 * Ansible Vault in the app: which vault IDs a project knows, whether each is unlocked, and what
 * the window may ask the main process to do. A password goes from the unlock dialog to the main
 * process once and is never sent back.
 */

/** The label of a vault that has none (an old-style `$ANSIBLE_VAULT;1.1;AES256` file). */
export const DEFAULT_VAULT_ID = 'default'

/** A vault ID is a label: letters, digits, `_`, `.` and `-`. It ends up in a command line. */
export const VAULT_ID_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/

export interface VaultIdStatus {
  id: string
  /** The password is known to the app now: entered, or taken from the keychain at start. */
  unlocked: boolean
  /** The password is in the system's keychain. */
  stored: boolean
  /** The project names the ID (its `.playwerk/project.json` or `ansible.cfg`). */
  declared: boolean
  /** How many encrypted files of the project have this ID (looked at up to a limit). */
  files: number
}

/** Where a password can be kept between runs of the app. */
export type VaultStorage =
  /** The system's keychain (macOS) or a keyring (Linux with libsecret or kwallet). */
  | 'keychain'
  /** Nowhere: this system has no safe place for it (Linux without a keyring), so it lives in memory until the app closes. */
  | 'session-only'

export interface VaultStatus {
  ids: VaultIdStatus[]
  storage: VaultStorage
}

/** What unlocking found out about the password. */
export type UnlockResult =
  /** It decrypted a file of this vault. */
  | { status: 'verified' }
  /** The project has no file of this vault to try it on; it is taken as it is. */
  | { status: 'unchecked' }
  | { status: 'wrong-password' }

/** A vault file read for editing. */
export type VaultReadResult =
  | { status: 'ok'; id: string; content: string; mtimeMs: number; size: number }
  /** The password of `id` is not known yet. */
  | { status: 'locked'; id: string }
  | { status: 'wrong-password'; id: string }
  | { status: 'not-a-vault-file' }

export type DecryptValueResult =
  | { status: 'ok'; text: string }
  | { status: 'locked'; id: string }
  | { status: 'wrong-password'; id: string }
  | { status: 'invalid' }

/** Longest value or file that is encrypted or decrypted through the window. */
export const MAX_VAULT_TEXT_BYTES = 5 * 1024 * 1024

/** Where something encrypted (or something that should be) is in the project; never a value. */
export interface VaultFileEntry {
  /** Relative to the project. */
  path: string
  /** The whole file is encrypted. */
  id: string
}

export interface VaultValueEntry {
  path: string
  /** 1-based line of `!vault`. */
  line: number
  /** The variable the value belongs to. */
  name?: string
  id: string
}

/** A secret that stands in plain text: the scanner found a variable that looks like one. */
export interface VaultGapEntry {
  path: string
  line: number
  variable: string
}

export interface VaultOverview {
  files: VaultFileEntry[]
  values: VaultValueEntry[]
  gaps: VaultGapEntry[]
  /** The project is bigger than what is looked at: this is not the whole picture. */
  incomplete: boolean
}
