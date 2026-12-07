/*
 * Completion in the Jinja playground: after `|` a filter, after `is` a test, elsewhere a variable.
 * Pure functions on the text and the caret, so the rules can be tested without a window.
 */

export interface CompletionContext {
  kind: 'filter' | 'test' | 'variable'
  /** What has been typed of the name so far. */
  prefix: string
  /** Where the typed part starts in the text. */
  start: number
}

/** What is to be completed at the caret, or undefined when the caret is not in a name. */
export function completionContext(text: string, caret: number): CompletionContext | undefined {
  const before = text.slice(0, caret)
  const typed = /[A-Za-z_][\w.]*$/.exec(before)
  // After a space or an operator a new name may begin, with nothing typed yet, only after `|` or `is`.
  const prefix = typed ? typed[0] : ''
  const start = caret - prefix.length
  const head = before.slice(0, start).trimEnd()
  if (/\|$/.test(head) && !/\|\|$/.test(head)) return { kind: 'filter', prefix, start }
  if (/(^|[\s(])is(\s+not)?$/.test(head)) return { kind: 'test', prefix, start }
  if (prefix === '') return undefined
  // Not the middle of a number or after a dot of an attribute (`a.b` is one name here, so it is covered).
  if (/\d$/.test(before.slice(0, start)) && /^\d/.test(prefix)) return undefined
  return { kind: 'variable', prefix, start }
}

/** The text with the name at the caret replaced by `name`, and where the caret goes. */
export function applyCompletion(
  text: string,
  caret: number,
  context: CompletionContext,
  name: string,
): { text: string; caret: number } {
  const next = text.slice(0, context.start) + name + text.slice(caret)
  return { text: next, caret: context.start + name.length }
}

/** Names Ansible always has; offered with the variables of the server. */
export const MAGIC_NAMES = [
  'inventory_hostname',
  'inventory_hostname_short',
  'hostvars',
  'groups',
  'group_names',
  'ansible_facts',
  'ansible_host',
  'ansible_user',
  'omit',
  'playbook_dir',
] as const

/** The names that begin with the typed part (case ignored), the shortest first, at most `limit`. */
export function matchNames(names: readonly string[], prefix: string, limit = 8): string[] {
  const wanted = prefix.toLowerCase()
  return [...new Set(names)]
    .filter((name) => name.toLowerCase().startsWith(wanted) && name !== prefix)
    .sort((a, b) => a.length - b.length || a.localeCompare(b))
    .slice(0, limit)
}
