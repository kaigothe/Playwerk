import type { EntryKind } from '@shared/workspace'

const VAULT_HEADER = '$ANSIBLE_VAULT;'

/** Files at the top of a project that are configuration, not playbooks. */
const CONFIG_FILES = new Set(['ansible.cfg'])
/** Playwerk's own project settings. */
const PROJECT_FILE = '.playwerk/project.json'

function isYaml(name: string): boolean {
  return /\.ya?ml$/i.test(name)
}

/**
 * Whether `classifyEntry` needs the beginning of the file to decide. Reading is limited to
 * these, so listing a large folder does not open every file.
 */
export function needsHead(path: string, isDirectory: boolean): boolean {
  if (isDirectory) return false
  const name = path.split('/').pop() ?? path
  if (!isYaml(name) && !/vault/i.test(name)) return false
  return true
}

/**
 * What an entry is in an Ansible project. `head` is the first bytes of a file (only given when
 * `needsHead` says so). Decided by name and place first, so the common cases cost nothing.
 */
export function classifyEntry(path: string, isDirectory: boolean, head?: string): EntryKind {
  const parts = path.split('/')
  const name = parts.at(-1) ?? path
  const parent = parts.at(-2)

  if (isDirectory) {
    // roles/<name> is a role; the roles folder itself is a plain folder.
    if (parts.length === 2 && parts[0] === 'roles') return 'role'
    return 'directory'
  }

  if (head?.startsWith(VAULT_HEADER)) return 'vault'
  if (name.endsWith('.j2')) return 'template'
  if (CONFIG_FILES.has(name) && parts.length === 1) return 'config'
  if (path === PROJECT_FILE) return 'config'

  const topFolder = parts.length > 1 ? parts[0] : undefined
  const inInventory =
    topFolder === 'inventory' ||
    topFolder === 'inventories' ||
    parent === 'group_vars' ||
    parent === 'host_vars' ||
    /^(hosts|inventory)(\.(ya?ml|ini))?$/.test(name)
  if (inInventory) return 'inventory'

  if (isYaml(name)) {
    // A playbook has plays, and a play names its hosts. Tasks and vars files inside roles do not.
    const inRole = parts[0] === 'roles'
    const place = parts.length === 1 || topFolder === 'playbooks'
    if (!inRole && place && head !== undefined && /^\s*-?\s*hosts\s*:/m.test(head))
      return 'playbook'
  }

  return 'file'
}
