import { parse } from 'yaml'

/*
 * What Ansible itself says about a host (M2-04): the variables as `ansible-inventory --host` (or a
 * generated play) reports them, and the facts of the host. Pure types and comparison, no Node.
 */

/** Ansible writes a value from a vault as this object, never as clear text. */
export interface VaultedValue {
  __ansible_vault: string
}

export function isVaulted(value: unknown): value is VaultedValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>)['__ansible_vault'] === 'string'
  )
}

export interface LiveVariables {
  /** The variables the host has, by name. Values from a vault are {@link VaultedValue}s. */
  vars: Record<string, unknown>
  /** Variables only a play adds (`play`), without Ansible's own magic variables. */
  playVars: Record<string, unknown>
}

export type LiveHostResult =
  | { status: 'ok'; live: LiveVariables; loadedAt: string }
  | { status: 'no-inventory' }
  | { status: 'no-ansible' }
  | { status: 'vault-locked' }
  | { status: 'failed'; message: string }

export interface FactsData {
  facts: Record<string, unknown>
  /** ISO time the facts were collected. */
  collectedAt: string
  /** They come from the cache, not from a new run. */
  cached: boolean
}

export type LiveFactsResult =
  | ({ status: 'ok' } & FactsData)
  | { status: 'no-inventory' }
  | { status: 'no-ansible' }
  | { status: 'vault-locked' }
  | { status: 'unreachable'; message: string }
  | { status: 'failed'; message: string }

/** How the static reading of a variable compares with what Ansible says. */
export type Comparison = 'same' | 'different' | 'expression' | 'live-only' | 'static-only'

/**
 * Compares the text a file holds for a variable with the value Ansible reports.
 *  - `expression`: the file holds Jinja; Ansible's answer is the evaluated value, no comparison.
 *  - `same` / `different`: both are plain values.
 */
export function compareValue(
  staticText: string,
  isExpression: boolean,
  encrypted: boolean,
  live: unknown,
): Comparison {
  if (encrypted) return isVaulted(live) ? 'same' : 'different'
  if (isExpression) return 'expression'
  let parsed: unknown = staticText
  try {
    parsed = parse(staticText)
  } catch {
    // Not valid YAML on its own (an excerpt): compare as text.
  }
  return equal(parsed, live) || String(live) === staticText ? 'same' : 'different'
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Names Ansible adds to every host and play; they are not the project's variables. */
const MAGIC =
  /^(ansible_|inventory_|group_names$|groups$|hostvars$|omit$|playbook_dir$|role_names$|vars$|environment$|module_setup$|play_hosts$|ansible$|role_path$)/

export function isMagicVariable(name: string): boolean {
  return MAGIC.test(name)
}

/** The text shown for a live value; vaulted values never show their ciphertext. */
export function liveText(value: unknown): string {
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}
