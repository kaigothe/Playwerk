import type { RenameKind } from './types'

export interface RenameSymbol {
  kind: RenameKind
  name: string
}

const indentOf = (line: string): number => /^ */.exec(line)![0].length
const KEY_LINE = /^\s*(?:-\s+)?([\w.-]+):(?:\s|$)/
/** Keys whose value is an expression or a variable name. */
const EXPRESSION_KEYS =
  /^(when|changed_when|failed_when|until|var|loop|with_\w+|that|register|loop_var|index_var)$/
/** Keys of plays and tasks: the key itself is no variable name. */
const STRUCTURE_KEYS = new Set([
  'name',
  'hosts',
  'tasks',
  'handlers',
  'pre_tasks',
  'post_tasks',
  'vars',
  'roles',
  'role',
  'become',
  'tags',
  'notify',
  'listen',
  'block',
  'rescue',
  'always',
  'loop_control',
  ...['when', 'loop', 'register', 'loop_var', 'index_var', 'changed_when', 'failed_when', 'until'],
])

const unquote = (raw: string): string => raw.trim().replace(/^(['"])(.*)\1$/, '$2')

/** The key a list item or value stands under: the line's own, or the nearest line above that is less indented. */
function keyOf(lines: string[], index: number): string | undefined {
  const line = lines[index]!
  const own = KEY_LINE.exec(line)
  // `- name: x` is a key; `- x` is an item of the key above.
  if (own && !/^\s*-\s+[^:]*$/.test(line)) return own[1]
  const indent = indentOf(line)
  for (let i = index - 1; i >= 0; i--) {
    const above = lines[i]!
    if (above.trim() === '' || /^\s*#/.test(above) || indentOf(above) > indent) continue
    const match = KEY_LINE.exec(above)
    if (match && indentOf(above) <= indent) return match[1]
  }
  return undefined
}

function inHandlers(lines: string[], index: number, path: string): boolean {
  if (/(^|\/)handlers\/[^/]+\.ya?ml$/.test(path)) return true
  let indent = indentOf(lines[index]!)
  for (let i = index - 1; i >= 0 && indent > 0; i--) {
    const line = lines[i]!
    if (line.trim() === '' || /^\s*#/.test(line) || indentOf(line) >= indent) continue
    indent = indentOf(line)
    if (/^\s*(?:-\s+)?handlers:\s*$/.test(line)) return true
  }
  return false
}

/** The comma separated entry at an offset of a list's text. */
function entryAt(list: string, offset: number): string {
  let start = 0
  for (const part of list.split(',')) {
    if (offset <= start + part.length) return part
    start += part.length + 1
  }
  return list
}

/**
 * What a rename at this cursor position is about, from the line and those around it: a name in
 * `notify`, `listen` or the `name` of a handler is a handler, one in `tags` a tag, one in
 * Jinja, in an expression key or a key that defines a variable, a variable. Nothing for any other
 * place (a task name, a module, a comment).
 */
export function symbolAt(
  text: string,
  line: number,
  column: number,
  path: string,
): RenameSymbol | undefined {
  const lines = text.replace(/\r/g, '').split('\n')
  const index = line - 1
  const source = lines[index]
  if (source === undefined || /^\s*#/.test(source)) return undefined
  const offset = column - 1

  const word = (): string | undefined => {
    for (const match of source.matchAll(/[A-Za-z_]\w*/g)) {
      if (offset >= match.index && offset <= match.index + match[0].length) return match[0]
    }
    return undefined
  }

  for (const match of source.matchAll(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g)) {
    if (offset > match.index + 1 && offset < match.index + match[0].length - 1) {
      const name = word()
      return name ? { kind: 'variable', name } : undefined
    }
  }

  const keyLine = KEY_LINE.exec(source)
  const valueStart = keyLine
    ? /^\s*(?:-\s+)?[\w.-]+:\s*/.exec(source)![0].length
    : /^\s*-?\s*/.exec(source)![0].length
  if (keyLine && offset < valueStart) {
    // On a key: a variable when it defines one, else nothing.
    const name = keyLine[1]!
    return word() === name &&
      !STRUCTURE_KEYS.has(name) &&
      !name.includes('.') &&
      !/^with_/.test(name)
      ? { kind: 'variable', name }
      : undefined
  }

  const key = keyOf(lines, index)
  const value = source.slice(valueStart).replace(/\s+#.*$/, '')
  const relative = offset - valueStart
  if (key === 'notify' || key === 'listen') {
    const flow = value.startsWith('[')
    const name = unquote(
      flow ? entryAt(value.slice(1, value.lastIndexOf(']')), relative - 1) : value,
    )
    return name ? { kind: 'handler', name } : undefined
  }
  if (key === 'name' && keyLine && inHandlers(lines, index, path)) {
    const name = unquote(value)
    return name ? { kind: 'handler', name } : undefined
  }
  if (key === 'tags') {
    const flow = value.startsWith('[')
    const name = unquote(
      flow
        ? entryAt(value.slice(1, value.lastIndexOf(']')), relative - 1)
        : entryAt(value, relative),
    )
    return /^[\w.-]+$/.test(name) ? { kind: 'tag', name } : undefined
  }
  if (key !== undefined && EXPRESSION_KEYS.test(key)) {
    const name = word()
    return name ? { kind: 'variable', name } : undefined
  }
  return undefined
}
