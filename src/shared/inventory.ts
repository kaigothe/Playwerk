/*
 * What `ansible-inventory` reports about the project's servers, as the window sees it. Playwerk
 * does not parse inventories itself: Ansible reads every format (YAML, INI, folders, plugins).
 */

/** Stands in for a value that is encrypted in the inventory; the text is never sent to the window. */
export interface EncryptedValue {
  __playwerk: 'vault'
}

export interface InventoryGroup {
  name: string
  /** Names of the groups directly below this one. */
  children: string[]
  /** Hosts that are directly in this group. */
  hosts: string[]
  /** Variables set on the group in the inventory file itself. */
  vars: Record<string, unknown>
}

export interface InventoryHost {
  name: string
  /** The groups this host is directly in, without `all`. */
  groups: string[]
  /** What Ansible reports for the host: its own variables and those of its groups. */
  vars: Record<string, unknown>
}

export interface InventoryModel {
  groups: Record<string, InventoryGroup>
  hosts: Record<string, InventoryHost>
  /** Groups that are in no other group (`all` itself left out), in the order Ansible lists them. */
  roots: string[]
}

/** A place where the project's servers can be listed from; relative to the project folder. */
export interface InventorySources {
  sources: string[]
  /** The one the project prefers (`.playwerk/project.json`, then `ansible.cfg`). */
  preferred: string | undefined
}

export type InventoryResult =
  | { status: 'ok'; source: string; model: InventoryModel }
  | {
      status: 'error'
      source: string
      /** Ansible's message, shortened. */
      message: string
      /** Where Ansible says the mistake is, relative to the project. */
      file?: string
      line?: number
    }
  /** Something in the inventory is encrypted and no vault is unlocked (or the password does not fit). */
  | { status: 'vault-locked'; source: string }
  /** Ansible is not installed (or not found). */
  | { status: 'no-ansible' }

export function isEncryptedValue(value: unknown): value is EncryptedValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { __playwerk?: unknown }).__playwerk === 'vault'
  )
}
