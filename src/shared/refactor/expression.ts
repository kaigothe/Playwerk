/*
 * Names in a Jinja expression with their place in the text: the part the renaming needs and the
 * variable model (`project-model/jinja.ts`) does not give, because it only reports names.
 */

export interface Ident {
  name: string
  /** Offset in the expression. */
  start: number
  end: number
}

export interface Literal {
  /** The text between the quotes. */
  text: string
  start: number
}

/** Words that are no variables. */
export const KEYWORDS = new Set([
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
  'self',
  'caller',
  'varargs',
  'kwargs',
  'defined',
  'undefined',
  'lookup',
  'query',
  'range',
  'dict',
  'namespace',
])

/** Strings made blank (the quotes stay), so that offsets are those of the original. */
function mask(expression: string): { masked: string; literals: Literal[] } {
  const literals: Literal[] = []
  let masked = ''
  let i = 0
  while (i < expression.length) {
    const char = expression[i]!
    if (char === '"' || char === "'") {
      let j = i + 1
      while (j < expression.length && expression[j] !== char) j += expression[j] === '\\' ? 2 : 1
      const end = Math.min(j, expression.length)
      literals.push({ text: expression.slice(i + 1, end), start: i + 1 })
      masked += char + ' '.repeat(Math.max(end - i - 1, 0)) + (j < expression.length ? char : '')
      i = j + 1
    } else {
      masked += char
      i++
    }
  }
  return { masked: masked.slice(0, expression.length), literals }
}

/** The bracket that is open at `index`, if any. */
function openBracket(masked: string, index: number): string | undefined {
  const stack: string[] = []
  for (let i = 0; i < index; i++) {
    const char = masked[i]!
    if ('([{'.includes(char)) stack.push(char)
    else if (')]}'.includes(char)) stack.pop()
  }
  return stack.at(-1)
}

/**
 * The names in an expression that stand for a variable, with their place; and the strings in it
 * (a name inside a string cannot be followed). Not an evaluator: attributes (`a.name`), filters,
 * tests, calls, keyword arguments and dictionary keys are left out.
 */
export function identifiersIn(expression: string): { idents: Ident[]; literals: Literal[] } {
  const { masked, literals } = mask(expression)
  const idents: Ident[] = []
  for (const match of masked.matchAll(/(?<![\w.])([A-Za-z_]\w*)(?!\w)/g)) {
    const name = match[1]!
    const start = match.index
    const before = masked.slice(0, start).trimEnd()
    const after = masked.slice(start + name.length)
    if (before.endsWith('.') || before.endsWith('|') || /\bis(\s+not)?$/.test(before)) continue
    if (/^\s*\(/.test(after)) continue
    const bracket = openBracket(masked, start)
    // `f(name=1)` is a keyword argument; `{name: 1}` is a dictionary key.
    if (/^\s*=(?!=)/.test(after) && bracket === '(') continue
    if (/^\s*:(?!:)/.test(after) && bracket === '{') continue
    if (KEYWORDS.has(name)) continue
    idents.push({ name, start, end: start + name.length })
  }
  return { idents, literals }
}

/** The names a `{% for %}`, `{% set %}` or `{% macro %}` makes up. */
export function localNames(expression: string): string[] {
  const { masked } = mask(expression)
  const names: string[] = []
  for (const match of masked.matchAll(/\bfor\s+([A-Za-z_][\w, ]*?)\s+in\b/g)) {
    match[1]!.split(',').forEach((name) => names.push(name.trim()))
  }
  for (const match of masked.matchAll(/\bset\s+([A-Za-z_]\w*)\s*=/g)) names.push(match[1]!)
  for (const match of masked.matchAll(/\bmacro\s+[A-Za-z_]\w*\s*\(([^)]*)\)/g)) {
    match[1]!.split(',').forEach((arg) => {
      const name = /^\s*([A-Za-z_]\w*)/.exec(arg)?.[1]
      if (name) names.push(name)
    })
  }
  return names
}

export interface Span {
  /** Offset of the expression in the text (after `{{` / `{%` and a `-`). */
  start: number
  expression: string
}

/** The `{{ … }}` and `{% … %}` parts of a text; comments `{# … #}` are left out. */
export function spansIn(text: string): Span[] {
  const spans: Span[] = []
  for (const match of text.matchAll(/\{\{(-?)([\s\S]*?)-?\}\}|\{%(-?)([\s\S]*?)-?%\}/g)) {
    const dash = (match[1] ?? match[3] ?? '') === '-' ? 1 : 0
    spans.push({ start: match.index + 2 + dash, expression: match[2] ?? match[4] ?? '' })
  }
  return spans
}
