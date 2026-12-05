import {
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  type Document,
  type Node,
  type Pair,
  type Scalar,
  type YAMLMap,
} from 'yaml'

/** A parsed YAML text with what is needed to say where things are. */
export interface Parsed {
  doc: Document.Parsed
  lines: LineCounter
  text: string
}

export function parseYaml(text: string): Parsed | { error: string } {
  const lines = new LineCounter()
  const doc = parseDocument(text, {
    lineCounter: lines,
    keepSourceTokens: true,
    prettyErrors: false,
    strict: false,
  })
  if (doc.errors.length > 0) return { error: doc.errors[0]!.message.split('\n')[0]! }
  return { doc, lines, text }
}

export const isParsed = (value: Parsed | { error: string }): value is Parsed => 'doc' in value

/** 1-based line where a node starts. */
export function lineOf(parsed: Parsed, node: Node | null | undefined): number {
  const start = node?.range?.[0]
  return start === undefined ? 1 : parsed.lines.linePos(start).line
}

/** The source text of a node, on one line and cut short. */
export function excerptOf(parsed: Parsed, node: Node | null | undefined, max = 80): string {
  if (!node?.range) return ''
  const raw = parsed.text.slice(node.range[0], node.range[1]).replace(/\s+/g, ' ').trim()
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw
}

/**
 * A value as a person reads it, not as the file spells it: a quoted string without its quotes, a
 * list of plain values as `[a, b, c]`. Anything more involved is the text of the file, as `excerptOf`.
 */
export function shownValue(parsed: Parsed, node: Node | null | undefined, max = 80): string {
  const cut = (text: string) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
  const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
  if (isScalar(node) && typeof node.value === 'string') return cut(flat(node.value))
  if (isSeq(node) && node.items.length > 0 && node.items.every((item) => isScalar(item))) {
    const items = node.items.map((item) =>
      typeof (item as Scalar).value === 'string'
        ? flat((item as Scalar).value as string)
        : excerptOf(parsed, item as Node, max),
    )
    return cut(`[${items.join(', ')}]`)
  }
  return excerptOf(parsed, node, max)
}

export function keyName(pair: Pair): string | undefined {
  return isScalar(pair.key) ? String(pair.key.value) : undefined
}

export function asMap(node: unknown): YAMLMap | undefined {
  return isMap(node) ? node : undefined
}

/** Items of a sequence, or of a single value taken as a list of one. */
export function itemsOf(node: unknown): Node[] {
  if (isSeq(node)) return node.items as Node[]
  return node === null || node === undefined ? [] : [node as Node]
}

/** The text of a scalar string node; undefined for anything else. */
export function stringOf(node: unknown): string | undefined {
  return isScalar(node) && typeof node.value === 'string' ? node.value : undefined
}

/** The value node of `key` in a map. */
export function get(map: YAMLMap, key: string): Node | undefined {
  const value = map.get(key, true)
  return value === undefined || value === null ? undefined : (value as Node)
}

/** A Jinja expression or statement in the text. */
export const hasJinja = (text: string): boolean => /\{\{|\{%/.test(text)
