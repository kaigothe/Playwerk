import { isMap, parseDocument } from 'yaml'
import type { Block } from './model'
import { expandRole, removeKey, setStructured, setValue, type OperationResult } from './operations'

/*
 * What the Baukasten shows and changes of a role in a play's `roles:` list: its `when`, its `tags`
 * and its variables (the other keys next to `role:`, and the ones under `vars:`). A role written
 * short is written out first (see `expandRole`).
 */

/** Keys of a role entry that are not variables of the role. */
const ROLE_KEYWORDS = new Set([
  'role',
  'name',
  'when',
  'tags',
  'vars',
  'become',
  'become_user',
  'become_method',
  'delegate_to',
  'environment',
  'apply',
  'no_log',
  'check_mode',
  'diff',
  'ignore_errors',
  'any_errors_fatal',
  'connection',
  'module_defaults',
  'collections',
  'tasks_from',
  'vars_from',
  'defaults_from',
  'handlers_from',
])

export interface RoleVariable {
  /** The keys to reach it: `['nginx_port']`, or `['vars', 'nginx_port']`. */
  route: string[]
  name: string
  /** The value as text for a field. */
  value: string
}

export interface RoleDetails {
  name: string
  when: string
  tags: string[]
  variables: RoleVariable[]
}

const show = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value))

/** What the form shows of the role at a path; undefined for anything else. */
export function roleDetails(text: string, block: Block): RoleDetails | undefined {
  if (block.type !== 'role') return undefined
  const document = parseDocument(text)
  const value = document.getIn(block.path as Array<string | number>) as unknown
  const node = isMap(document.getIn(block.path as Array<string | number>, true))
    ? (document.getIn(block.path as Array<string | number>, true) as { toJSON: () => unknown })
    : undefined
  const data = (node ? node.toJSON() : { role: value }) as Record<string, unknown>
  const variables: RoleVariable[] = []
  for (const [key, entry] of Object.entries(data)) {
    if (!ROLE_KEYWORDS.has(key)) variables.push({ route: [key], name: key, value: show(entry) })
  }
  const under = data['vars']
  if (under && typeof under === 'object' && !Array.isArray(under)) {
    for (const [key, entry] of Object.entries(under)) {
      variables.push({ route: ['vars', key], name: key, value: show(entry) })
    }
  }
  const tags = data['tags']
  return {
    name: block.name ?? '',
    when:
      typeof data['when'] === 'string'
        ? data['when']
        : data['when'] === undefined
          ? ''
          : show(data['when']),
    tags: Array.isArray(tags) ? tags.map(String) : typeof tags === 'string' ? [tags] : [],
    variables,
  }
}

/** A typed value as YAML would read it: `true`, `8443` and text. */
function typed(raw: string): string | number | boolean {
  const text = raw.trim()
  if (text === 'true') return true
  if (text === 'false') return false
  if (/^-?\d+$/.test(text) && Math.abs(Number(text)) < Number.MAX_SAFE_INTEGER) return Number(text)
  if (/^-?\d+\.\d+$/.test(text)) return Number(text)
  return raw
}

function onMapping(
  text: string,
  path: Block['path'],
  change: (written: string) => OperationResult,
): OperationResult {
  const expanded = expandRole(text, path)
  if (!expanded.ok) return expanded
  return change(expanded.text)
}

/** Sets a single value of the role (`when`, a variable); an empty text removes the key. */
export function setRoleValue(
  text: string,
  path: Block['path'],
  route: readonly string[],
  raw: string,
): OperationResult {
  if (raw === '') return removeRoleKey(text, path, route)
  return onMapping(text, path, (written) => setValue(written, path, route, typed(raw)))
}

/** Sets the tags (one entry per line); none removes the key. */
export function setRoleTags(text: string, path: Block['path'], tags: string[]): OperationResult {
  if (tags.length === 0) return removeRoleKey(text, path, ['tags'])
  return onMapping(text, path, (written) => setStructured(written, path, ['tags'], tags))
}

/** Removes a key of the role; a key that is not there is not an error. */
export function removeRoleKey(
  text: string,
  path: Block['path'],
  route: readonly string[],
): OperationResult {
  return onMapping(text, path, (written) => {
    const result = removeKey(written, path, route)
    return result.ok || result.reason !== 'That key is not there.' ? result : { ok: true, text }
  })
}
