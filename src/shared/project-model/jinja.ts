/*
 * Names of variables in Jinja text. Not an evaluator: it finds the identifiers that stand for a
 * variable, leaving out keywords, function names, filters, attributes and what is inside strings.
 */

const KEYWORDS = new Set([
  'true',
  'false',
  'none',
  'null',
  'and',
  'or',
  'not',
  'in',
  'is',
  'if',
  'else',
  'elif',
  'endif',
  'for',
  'endfor',
  'set',
  'endset',
  'macro',
  'endmacro',
  'call',
  'endcall',
  'block',
  'endblock',
  'extends',
  'include',
  'import',
  'from',
  'as',
  'with',
  'endwith',
  'without',
  'context',
  'filter',
  'endfilter',
  'raw',
  'endraw',
  'do',
  'continue',
  'break',
  'recursive',
  'scoped',
  'ignore',
  'missing',
  'loop',
  'item',
  'ansible_loop',
  'ansible_loop_var',
  'lookup',
  'query',
  'range',
  'dict',
  'lipsum',
  'cycler',
  'joiner',
  'namespace',
  'defined',
  'undefined',
  'self',
  'caller',
  'varargs',
  'kwargs',
])

/** Everything between quotes goes: a string is no variable. */
function withoutStrings(text: string): string {
  return text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, ' ""')
}

/** Names that a `{% for %}` or `{% set %}` makes up: not variables of the project. */
export function localsIn(expression: string): string[] {
  const text = withoutStrings(expression)
  const names: string[] = []
  for (const match of text.matchAll(/\bfor\s+([A-Za-z_][\w, ]*?)\s+in\b/g)) {
    match[1]!.split(',').forEach((name) => names.push(name.trim()))
  }
  for (const match of text.matchAll(/\bset\s+([A-Za-z_]\w*)\s*=/g)) names.push(match[1]!)
  return names
}

/**
 * The variable names an expression uses, once each, in order. `known` are names that are not
 * variables (the locals of a whole template: a loop variable is used after the `for` that names it).
 */
export function namesInExpression(
  expression: string,
  known: ReadonlySet<string> = new Set(),
): string[] {
  const text = withoutStrings(expression)
  const found: string[] = []
  const locals = new Set<string>([...known, ...localsIn(expression)])

  for (const match of text.matchAll(/(?<![\w.])([A-Za-z_]\w*)(?!\w)/g)) {
    const name = match[1]!
    const index = match.index
    const before = text.slice(0, index).trimEnd()
    const after = text.slice(index + name.length)
    // After a `.` or a `|` or `is`: an attribute, a filter or a test, not a variable.
    if (before.endsWith('.') || before.endsWith('|') || /\bis(\s+not)?$/.test(before)) continue
    // A name followed by `(` is a function or a filter call; `name=` inside a call is a keyword argument.
    if (/^\s*\(/.test(after)) continue
    if (/^\s*=(?!=)/.test(after) && /\(\s*[^)]*$/.test(before)) continue
    if (KEYWORDS.has(name) || locals.has(name)) continue
    if (!found.includes(name)) found.push(name)
  }
  return found
}

export interface JinjaSpan {
  /** 0-based offset in the text. */
  offset: number
  /** The expression inside the delimiters. */
  expression: string
}

/** The `{{ … }}` and `{% … %}` parts of a text. */
export function jinjaSpans(text: string): JinjaSpan[] {
  const spans: JinjaSpan[] = []
  for (const match of text.matchAll(/\{\{-?([\s\S]*?)-?\}\}|\{%-?([\s\S]*?)-?%\}/g)) {
    spans.push({ offset: match.index, expression: (match[1] ?? match[2] ?? '').trim() })
  }
  return spans
}
