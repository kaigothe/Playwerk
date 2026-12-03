import {
  isMap,
  isPair,
  isScalar,
  parse,
  parseDocument,
  Scalar,
  YAMLMap,
  type Document,
  type Pair,
} from 'yaml'

/*
 * Changes to a YAML inventory, made on the parsed document and not by writing the whole file
 * anew: comments, order and quoting of everything that is not touched stay as they are, so a
 * change shows up in Git as only the lines that changed.
 */

export type RejectReason = 'invalid-yaml' | 'invalid-name' | 'exists' | 'not-found' | 'cycle'

export class InventoryEditError extends Error {
  constructor(
    readonly reason: RejectReason,
    message: string,
  ) {
    super(message)
  }
}

/** Host names: letters, digits, `.`, `_`, `-` (also addresses). Ansible group names: no dashes. */
export const HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/
export const GROUP_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
export const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/

export type VarValue = string | number | boolean

/** What a user typed as a value: `8080` and `true` are saved as number and boolean, the rest as text. */
export function coerceValue(raw: string): VarValue {
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  try {
    const parsed: unknown = parse(trimmed)
    if (typeof parsed === 'number' || typeof parsed === 'boolean') return parsed
  } catch {
    // Not YAML: it is text.
  }
  return raw
}

export function loadInventory(text: string): Document {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) {
    throw new InventoryEditError('invalid-yaml', doc.errors[0]!.message.split('\n')[0]!)
  }
  if (doc.contents === null) doc.contents = doc.createNode({ all: {} }) as never
  if (!isMap(doc.contents)) {
    throw new InventoryEditError('invalid-yaml', 'The inventory must be a mapping of groups.')
  }
  return doc
}

const keyOf = (pair: Pair): unknown => (isScalar(pair.key) ? pair.key.value : pair.key)

function check(pattern: RegExp, name: string, what: string): void {
  if (!pattern.test(name))
    throw new InventoryEditError('invalid-name', `${what} "${name}" cannot be used.`)
}

/** The map under `key` of a map; created when missing, and when it is empty (`hosts:`). */
function ensureMap(parent: YAMLMap, key: string): YAMLMap {
  const existing = parent.get(key, true)
  if (isMap(existing)) return existing
  if (
    existing !== undefined &&
    existing !== null &&
    !(isScalar(existing) && existing.value === null)
  ) {
    throw new InventoryEditError('invalid-yaml', `"${key}" must be a mapping.`)
  }
  const created = new YAMLMap()
  parent.set(key, created)
  return created
}

/** Where every group is written: below `all`, or at the top. Pairs, so the key can be renamed. */
function groupPairs(
  doc: Document,
): Array<{ name: string; pair: Pair; parent: YAMLMap; parentName: string }> {
  const found: Array<{ name: string; pair: Pair; parent: YAMLMap; parentName: string }> = []
  const root = doc.contents as YAMLMap
  const visit = (map: YAMLMap, parentName: string, depth: number) => {
    if (depth > 50) return
    const children = map.get('children', true)
    if (!isMap(children)) return
    for (const pair of children.items) {
      const name = String(keyOf(pair))
      found.push({ name, pair, parent: children, parentName })
      if (isMap(pair.value)) visit(pair.value, name, depth + 1)
    }
  }
  for (const pair of root.items) {
    const name = String(keyOf(pair))
    if (name !== 'all') found.push({ name, pair, parent: root, parentName: 'all' })
    if (isMap(pair.value)) visit(pair.value, name, 0)
  }
  return found
}

/** The map of a group (made, if the group is written as `name:` with nothing below). */
function groupMap(doc: Document, name: string): YAMLMap {
  if (name === 'all') {
    const root = doc.contents as YAMLMap
    return ensureMap(root, 'all')
  }
  // Prefer the place that has content: a group may be named in several places.
  const places = groupPairs(doc).filter((place) => place.name === name)
  if (places.length === 0)
    throw new InventoryEditError('not-found', `Group "${name}" does not exist.`)
  const place = places.find((candidate) => isMap(candidate.pair.value)) ?? places[0]!
  if (isMap(place.pair.value)) return place.pair.value
  const created = new YAMLMap()
  place.pair.value = created
  return created
}

function hostsOf(group: YAMLMap): YAMLMap | undefined {
  const hosts = group.get('hosts', true)
  return isMap(hosts) ? hosts : undefined
}

/** Every group map in the document, `all` first, with its name. */
function allGroupMaps(doc: Document): Array<{ name: string; map: YAMLMap }> {
  const root = doc.contents as YAMLMap
  const maps: Array<{ name: string; map: YAMLMap }> = []
  const all = root.get('all', true)
  if (isMap(all)) maps.push({ name: 'all', map: all })
  for (const place of groupPairs(doc)) {
    if (isMap(place.pair.value)) maps.push({ name: place.name, map: place.pair.value })
  }
  return maps
}

/** The groups a host is written in (directly). */
export function groupsOfHost(doc: Document, host: string): string[] {
  return allGroupMaps(doc)
    .filter(({ map }) => hostsOf(map)?.has(host))
    .map(({ name }) => name)
}

export function hostExists(doc: Document, host: string): boolean {
  return groupsOfHost(doc, host).length > 0
}

export function groupExists(doc: Document, name: string): boolean {
  return name === 'all' || groupPairs(doc).some((place) => place.name === name)
}

function setScalarVars(target: YAMLMap, vars: Record<string, VarValue | null>): void {
  for (const [key, value] of Object.entries(vars)) {
    check(VAR_NAME, key, 'Variable name')
    if (value === null) target.delete(key)
    else target.set(key, new Scalar(value))
  }
}

/** Takes the variables of a host out of a `hosts` entry that may be empty (`name:`). */
function hostEntryMap(hosts: YAMLMap, host: string): YAMLMap {
  const entry = hosts.get(host, true)
  if (isMap(entry)) return entry
  const created = new YAMLMap()
  hosts.set(host, created)
  return created
}

/** Writes a host into a group (`all` when none), with variables if there are any. */
export function addHost(
  doc: Document,
  host: string,
  group: string | undefined,
  vars: Record<string, VarValue | null> = {},
): void {
  check(HOST_NAME, host, 'Host name')
  if (hostExists(doc, host))
    throw new InventoryEditError('exists', `Host "${host}" already exists.`)
  const hosts = ensureMap(groupMap(doc, group ?? 'all'), 'hosts')
  hosts.set(host, new Scalar(null))
  const present = Object.entries(vars).filter(([, value]) => value !== null)
  if (present.length > 0) setScalarVars(hostEntryMap(hosts, host), vars)
}

/** Puts an existing host into one more group. */
export function addHostToGroup(doc: Document, host: string, group: string): void {
  if (!hostExists(doc, host))
    throw new InventoryEditError('not-found', `Host "${host}" does not exist.`)
  const hosts = ensureMap(groupMap(doc, group), 'hosts')
  if (!hosts.has(host)) hosts.set(host, new Scalar(null))
}

function dropEmpty(group: YAMLMap, key: string): void {
  const map = group.get(key, true)
  if (isMap(map) && map.items.length === 0) group.delete(key)
}

/** Takes a host out of one group, or out of the whole inventory (no group given). */
export function removeHost(doc: Document, host: string, group?: string): void {
  if (!hostExists(doc, host))
    throw new InventoryEditError('not-found', `Host "${host}" does not exist.`)
  for (const { name, map } of allGroupMaps(doc)) {
    if (group !== undefined && name !== group) continue
    hostsOf(map)?.delete(host)
    dropEmpty(map, 'hosts')
  }
}

/** Sets variables of a host where it is first written; a `null` value removes the variable. */
export function setHostVars(
  doc: Document,
  host: string,
  vars: Record<string, VarValue | null>,
): void {
  const where = allGroupMaps(doc).find(({ map }) => hostsOf(map)?.has(host))
  if (!where) throw new InventoryEditError('not-found', `Host "${host}" does not exist.`)
  const hosts = hostsOf(where.map)!
  const entry = hostEntryMap(hosts, host)
  setScalarVars(entry, vars)
  if (entry.items.length === 0) hosts.set(host, new Scalar(null))
}

/** The variables a host has where it is written in this file (scalars only). */
export function hostVarsInFile(doc: Document, host: string): Record<string, unknown> {
  const where = allGroupMaps(doc).find(({ map }) => hostsOf(map)?.has(host))
  const entry = where ? hostsOf(where.map)!.get(host, true) : undefined
  return isMap(entry) ? ((entry.toJSON() as Record<string, unknown>) ?? {}) : {}
}

/** Moves a host from one group to another, with its variables. */
export function moveHost(doc: Document, host: string, from: string, to: string): void {
  const source = hostsOf(groupMap(doc, from))
  if (!source?.has(host))
    throw new InventoryEditError('not-found', `Host "${host}" is not in "${from}".`)
  const entry = source.get(host, true)
  const target = ensureMap(groupMap(doc, to), 'hosts')
  if (!target.has(host)) target.set(host, entry ?? new Scalar(null))
  source.delete(host)
  dropEmpty(groupMap(doc, from), 'hosts')
}

export function addGroup(doc: Document, name: string, parent?: string): void {
  check(GROUP_NAME, name, 'Group name')
  if (groupExists(doc, name))
    throw new InventoryEditError('exists', `Group "${name}" already exists.`)
  const children = ensureMap(groupMap(doc, parent ?? 'all'), 'children')
  children.set(name, new Scalar(null))
}

export function renameGroup(doc: Document, from: string, to: string): void {
  check(GROUP_NAME, to, 'Group name')
  if (!groupExists(doc, from) || from === 'all') {
    throw new InventoryEditError('not-found', `Group "${from}" does not exist.`)
  }
  if (groupExists(doc, to)) throw new InventoryEditError('exists', `Group "${to}" already exists.`)
  // The group may be named in several places (defined once, listed below other groups).
  for (const place of groupPairs(doc)) {
    if (place.name === from && isScalar(place.pair.key)) place.pair.key.value = to
  }
}

/** Takes a group out. Its hosts and subgroups are not lost: they go to the group above. */
export function removeGroup(doc: Document, name: string): void {
  if (name === 'all' || !groupExists(doc, name)) {
    throw new InventoryEditError('not-found', `Group "${name}" does not exist.`)
  }
  const places = groupPairs(doc).filter((place) => place.name === name)
  const defined = places.find((place) => isMap(place.pair.value))
  if (defined) {
    const content = defined.pair.value as YAMLMap
    const parentName = defined.parentName
    const hosts = hostsOf(content)
    const elsewhere = (host: string) => groupsOfHost(doc, host).some((group) => group !== name)
    if (hosts) {
      const target = ensureMap(groupMap(doc, parentName), 'hosts')
      for (const pair of [...hosts.items]) {
        const host = String(keyOf(pair))
        if (!elsewhere(host) && !target.has(host)) target.set(host, pair.value ?? new Scalar(null))
      }
    }
    const children = content.get('children', true)
    if (isMap(children)) {
      const target = ensureMap(groupMap(doc, parentName), 'children')
      for (const pair of [...children.items]) {
        const child = String(keyOf(pair))
        if (!target.has(child)) target.set(child, pair.value ?? new Scalar(null))
      }
    }
  }
  for (const place of places) {
    // Dropping the pair from its map; the map may then be empty.
    place.parent.items = place.parent.items.filter((pair) => pair !== place.pair)
  }
  for (const { map } of allGroupMaps(doc)) {
    dropEmpty(map, 'children')
    dropEmpty(map, 'hosts')
  }
}

/** Puts a group below another one (`undefined`: below `all`, at the top). */
export function moveGroup(doc: Document, name: string, parent: string | undefined): void {
  if (name === 'all' || !groupExists(doc, name)) {
    throw new InventoryEditError('not-found', `Group "${name}" does not exist.`)
  }
  const target = parent ?? 'all'
  if (target === name || isInside(doc, target, name)) {
    throw new InventoryEditError('cycle', 'A group cannot be moved below itself.')
  }
  if (target !== 'all' && !groupExists(doc, target)) {
    throw new InventoryEditError('not-found', `Group "${target}" does not exist.`)
  }
  const places = groupPairs(doc).filter((place) => place.name === name)
  const defined = places.find((place) => isMap(place.pair.value)) ?? places[0]!
  const value = defined.pair.value ?? new Scalar(null)
  for (const place of places) {
    place.parent.items = place.parent.items.filter((pair) => pair !== place.pair)
  }
  const children = ensureMap(groupMap(doc, target), 'children')
  children.set(name, value)
  for (const { map } of allGroupMaps(doc)) dropEmpty(map, 'children')
}

/** Is `name` somewhere below `ancestor`? */
function isInside(doc: Document, name: string, ancestor: string): boolean {
  const seen = new Set<string>()
  const walk = (group: string): boolean => {
    if (seen.has(group)) return false
    seen.add(group)
    const content = groupPairs(doc)
      .filter((place) => place.name === group && isMap(place.pair.value))
      .flatMap((place) => {
        const children = (place.pair.value as YAMLMap).get('children', true)
        return isMap(children) ? children.items.map((pair) => String(keyOf(pair))) : []
      })
    return content.includes(name) || content.some((child) => walk(child))
  }
  return walk(ancestor)
}

export function serialize(doc: Document): string {
  // New empty values are written as `name:`, as people write them; existing ones keep their text.
  return doc.toString({ nullStr: '', lineWidth: 0 })
}

export { isPair }
