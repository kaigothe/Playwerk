import { isHidden, isSecretValue, isVaulted } from './live'
import type { ResolvedVariable } from './project-model/precedence'

/*
 * Comparing two servers: their variables (as the files say, and as Ansible reports them) and
 * their facts, side by side. The logic is here, pure, so it can be tested without a window.
 */

export type CompareCategory = 'variables' | 'live' | 'facts'
export type CompareStatus = 'same' | 'different' | 'only-left' | 'only-right'

export interface CompareRow {
  category: CompareCategory
  /** The name; for nested values the path (`ansible_facts.os.name` is shown as `os.name`). */
  key: string
  left?: string
  right?: string
  status: CompareStatus
  /** Where the value is defined (file and line), for the variables the files explain. */
  leftOrigin?: string
  rightOrigin?: string
  /** A value cannot be compared (encrypted): the sides are said to be equal only when both are encrypted. */
  hidden?: boolean
}

/** What shows for a value nobody may read; two of them are taken as equal, as the texts differ by chance. */
export const HIDDEN_TEXT = '••••'

const MAX_DEPTH = 6
const MAX_TEXT = 300

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  const json = JSON.stringify(value) ?? String(value)
  return json.length > MAX_TEXT ? `${json.slice(0, MAX_TEXT)}…` : json
}

/**
 * A value of nested mappings as a flat list: `{a: {b: 1}}` becomes `a.b` → `1`. Lists and scalars
 * are the leaves (a list is compared as a whole). Values nobody may read become the hidden text.
 */
export function flatten(value: unknown, prefix = '', depth = 0): Record<string, string> {
  if (isHidden(value) || isVaulted(value) || isSecretValue(value)) return { [prefix]: HIDDEN_TEXT }
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && depth < MAX_DEPTH) {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return prefix === '' ? {} : { [prefix]: '{}' }
    return Object.assign(
      {},
      ...entries.map(([key, inner]) =>
        flatten(inner, prefix === '' ? key : `${prefix}.${key}`, depth + 1),
      ),
    ) as Record<string, string>
  }
  return { [prefix]: textOf(value) }
}

export interface Side {
  text: string
  origin?: string | undefined
}

/** The rows for two lists of named values; every name of either side comes out once, in order. */
export function compareSides(
  category: CompareCategory,
  left: ReadonlyMap<string, Side>,
  right: ReadonlyMap<string, Side>,
): CompareRow[] {
  const keys = [...new Set([...left.keys(), ...right.keys()])].sort((a, b) => a.localeCompare(b))
  return keys.map((key): CompareRow => {
    const l = left.get(key)
    const r = right.get(key)
    const hidden = l?.text === HIDDEN_TEXT || r?.text === HIDDEN_TEXT
    const status: CompareStatus =
      l === undefined
        ? 'only-right'
        : r === undefined
          ? 'only-left'
          : l.text === r.text || (l.text === HIDDEN_TEXT && r.text === HIDDEN_TEXT)
            ? 'same'
            : 'different'
    return {
      category,
      key,
      status,
      ...(l && { left: l.text, ...(l.origin && { leftOrigin: l.origin }) }),
      ...(r && { right: r.text, ...(r.origin && { rightOrigin: r.origin }) }),
      ...(hidden && { hidden }),
    }
  })
}

/** The variables the files explain: the winning definition of each, with where it is defined. */
export function sidesOfVariables(variables: readonly ResolvedVariable[]): Map<string, Side> {
  const sides = new Map<string, Side>()
  for (const variable of variables) {
    const { winner } = variable
    sides.set(variable.name, {
      text: winner.certainty === 'encrypted' ? HIDDEN_TEXT : winner.value,
      origin: `${winner.path}:${winner.line}`,
    })
  }
  return sides
}

/** A mapping (what Ansible reports, or the facts) as sides: nested values flattened. */
export function sidesOfValues(values: Record<string, unknown>): Map<string, Side> {
  const sides = new Map<string, Side>()
  for (const [key, text] of Object.entries(flatten(values))) sides.set(key, { text })
  return sides
}

export interface CompareFilter {
  onlyDifferences: boolean
  /** All categories when empty. */
  category: CompareCategory | ''
  /** Part of the name or of a value, case ignored. */
  search: string
}

export function filterRows(rows: readonly CompareRow[], filter: CompareFilter): CompareRow[] {
  const wanted = filter.search.trim().toLowerCase()
  return rows.filter((row) => {
    if (filter.category !== '' && row.category !== filter.category) return false
    if (filter.onlyDifferences && row.status === 'same') return false
    if (wanted === '') return true
    return [row.key, row.left, row.right].some((text) => text?.toLowerCase().includes(wanted))
  })
}

/** How many rows of each status, for the summary above the table. */
export function countRows(rows: readonly CompareRow[]): Record<CompareStatus, number> {
  const counts: Record<CompareStatus, number> = {
    same: 0,
    different: 0,
    'only-left': 0,
    'only-right': 0,
  }
  for (const row of rows) counts[row.status]++
  return counts
}
