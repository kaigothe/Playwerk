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

/** One line of a change shown before it is saved. */
export interface DiffLine {
  kind: 'same' | 'add' | 'del'
  text: string
}

export interface FileDiff {
  /** Relative to the project. */
  path: string
  /** The file does not exist yet. */
  isNew: boolean
  /** Changed lines with a few lines around them; `null` marks left-out stretches of unchanged lines. */
  lines: Array<DiffLine | null>
}

/** A change to the inventory made through the forms. Variable values are text; numbers and `true`/`false` are saved as such. */
export type InventoryChange =
  | {
      type: 'saveHost'
      /** Existing host (change) or new one (create). */
      name: string
      /** Groups the host is in afterwards; none means `all`. */
      groups: string[]
      /** Connection and other variables; an empty value removes the variable. */
      vars: Record<string, string>
      /** Where the variables are written: in the inventory file, or in `host_vars/<host>.yml`. */
      varsIn: 'inventory' | 'host_vars'
    }
  | { type: 'removeHost'; name: string }
  | { type: 'addGroup'; name: string; parent?: string | undefined }
  | { type: 'renameGroup'; from: string; to: string }
  | { type: 'removeGroup'; name: string }
  | { type: 'moveGroup'; name: string; parent?: string | undefined }

export type EditRejection = {
  status: 'rejected'
  reason: 'unsupported-source' | 'invalid-yaml' | 'invalid-name' | 'exists' | 'not-found' | 'cycle'
  message: string
}

export type InventoryPreview = { status: 'ok'; files: FileDiff[] } | EditRejection

export type InventoryApplied =
  | { status: 'ok'; result: InventoryResult }
  | EditRejection
  /** Ansible could not read the inventory after the change; the files are as they were. */
  | { status: 'invalid'; message: string }

export type InventoryConverted =
  { status: 'ok'; path: string } | EditRejection | { status: 'failed'; message: string }
