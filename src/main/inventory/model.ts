import type { InventoryGroup, InventoryHost, InventoryModel } from '@shared/inventory'

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

/** Ansible shows an encrypted value as `{"__ansible_vault": "<ciphertext>"}`; the window never gets that text. */
function hideEncrypted(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return value.map((entry) => hideEncrypted(entry, depth + 1))
  if (!isObject(value)) return value
  if ('__ansible_vault' in value) return { __playwerk: 'vault' }
  if (depth > 20) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, hideEncrypted(entry, depth + 1)]),
  )
}

const hideAll = (vars: unknown): Record<string, unknown> =>
  isObject(vars) ? (hideEncrypted(vars) as Record<string, unknown>) : {}

/**
 * Reads the output of `ansible-inventory --list`: groups with their hosts and children, and the
 * variables Ansible reports per host (`_meta.hostvars`). Undefined if the text is not that.
 */
export function parseInventoryList(stdout: string): InventoryModel | undefined {
  const start = stdout.indexOf('{')
  if (start < 0) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout.slice(start))
  } catch {
    return undefined
  }
  if (!isObject(parsed)) return undefined

  const meta = isObject(parsed['_meta']) ? parsed['_meta'] : {}
  const hostvars = isObject(meta['hostvars']) ? meta['hostvars'] : {}

  const groups: Record<string, InventoryGroup> = {}
  const hosts: Record<string, InventoryHost> = {}
  const ensureHost = (name: string): InventoryHost =>
    (hosts[name] ??= { name, groups: [], vars: hideAll(hostvars[name]) })

  for (const [name, raw] of Object.entries(parsed)) {
    if (name === '_meta' || !isObject(raw)) continue
    const group: InventoryGroup = {
      name,
      children: strings(raw['children']),
      hosts: strings(raw['hosts']),
      vars: hideAll(raw['vars']),
    }
    groups[name] = group
    for (const host of group.hosts) {
      const entry = ensureHost(host)
      if (name !== 'all') entry.groups.push(name)
    }
  }
  // A host with variables but in no listed group still exists.
  for (const name of Object.keys(hostvars)) ensureHost(name)

  // Everything is below `all`; what counts is being the child of some other group.
  const nested = new Set(
    Object.values(groups)
      .filter((group) => group.name !== 'all')
      .flatMap((group) => group.children),
  )
  const roots = Object.keys(groups).filter((name) => name !== 'all' && !nested.has(name))
  return { groups, hosts, roots }
}
