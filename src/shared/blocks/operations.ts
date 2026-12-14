import { isMap, isScalar, parseDocument, stringify, type Node, type YAMLMap } from 'yaml'
import { findBlock, flatBlocks, parseBlocks, type Block, type Section } from './model'

/*
 * Changes to a playbook as changes of lines (and, for one value, of the characters of that value):
 * what is not touched stays as it was, byte for byte, with its comments. Every result is read
 * again, and a change that would make the text invalid YAML is refused.
 */

export type OperationResult = { ok: true; text: string } | { ok: false; reason: string }

/** Where a block goes: into a list of a play or a block (or the top level), at a position. */
export interface Target {
  /** The block that holds the list; undefined for the top level. */
  parent?: Block['path']
  /** The list of the parent: `tasks`, `handlers`, `block`, `rescue`, ...; needed for a parent. */
  section?: string
  /** Position in the list; the end when it is beyond the last. */
  index: number
}

const eolOf = (text: string): string => (text.includes('\r\n') ? '\r\n' : '\n')
const linesOf = (text: string): string[] => text.split('\n')
const joinLines = (lines: string[]): string => lines.join('\n')

function isBlank(line: string): boolean {
  return line.replace(/\r$/, '').trim() === ''
}

function checked(before: string, after: string): OperationResult {
  const result = parseBlocks(after)
  if (result.error) return { ok: false, reason: `The result is no valid YAML: ${result.error}` }
  return { ok: true, text: after }
}

const same = (a: ReadonlyArray<string | number>, b: ReadonlyArray<string | number>): boolean =>
  a.length === b.length && a.every((part, index) => part === b[index])

/** The block at a path, with the list it is in. */
function locate(blocks: readonly Block[], path: Block['path']): Block | undefined {
  return flatBlocks(blocks).find((block) => same(block.path, path))
}

/** The siblings a target position is among, and the column of their `- `. */
function listOf(
  blocks: readonly Block[],
  text: string,
  target: Target,
):
  | { siblings: Block[]; indent: number; headerLine?: number; owner?: Block; sectionKey?: string }
  | string {
  if (target.parent === undefined) {
    const first = blocks[0]
    return { siblings: [...blocks], indent: first ? first.indent : 0 }
  }
  const owner = locate(blocks, target.parent)
  if (!owner) return 'The target block does not exist.'
  if (!target.section) return 'Name the list of the target block.'
  const section: Section | undefined = owner.sections.find(
    (candidate) => candidate.key === target.section,
  )
  if (!section) {
    // The list does not exist yet: it is added at the end of the owner.
    if (owner.type !== 'play' && owner.type !== 'block')
      return 'That block cannot hold other blocks.'
    // The key stands two columns in from the `- `, its items two more.
    return { siblings: [], indent: owner.indent + 4, owner, sectionKey: target.section }
  }
  const first = section.blocks[0]
  const keyIndent = /^ */.exec(linesOf(text)[section.line - 1]!)![0].length
  return {
    siblings: section.blocks,
    indent: first ? first.indent : keyIndent + 2,
    headerLine: section.line,
  }
}

const shift = (line: string, by: number): string => {
  if (isBlank(line)) return line
  if (by >= 0) return ' '.repeat(by) + line
  const lead = /^ */.exec(line)![0].length
  return line.slice(Math.min(-by, lead))
}

/** Do the siblings stand apart by an empty line? Then a new one does too. */
function separated(lines: string[], siblings: Block[]): boolean {
  for (let i = 1; i < siblings.length; i++) {
    const before = siblings[i - 1]!.endLine
    const after = siblings[i]!.startLine
    if (after - before > 1 && lines.slice(before, after - 1).every(isBlank)) return true
  }
  return false
}

/** The width of the smallest step the lines of a text are indented by; 2 when there is none. */
function stepOf(lines: string[], keyColumn: number): number {
  let step = Infinity
  for (const line of lines) {
    if (isBlank(line) || line.trimStart().startsWith('#')) continue
    const indent = /^ */.exec(line)![0].length
    if (indent > keyColumn) step = Math.min(step, indent - keyColumn)
  }
  return Number.isFinite(step) ? step : 2
}

/**
 * The snippet in the indentation style of the list it goes into: a module's example may indent
 * by four, or put the key three columns behind the dash, while the file uses two. Takes the
 * column of the keys and the step of the first sibling that has nested lines.
 */
function inStyleOf(block: string[], text: string, siblings: Block[]): string[] {
  if (block.length < 2) return block
  const lines = linesOf(text)
  const dashed = /^(\s*)-(\s+)/
  // The style of the file: the key column behind the dash and the step of what is nested.
  let keyOffset = 2
  let step: number | undefined
  for (const sibling of siblings) {
    const own = lines.slice(sibling.itemLine - 1, sibling.endLine)
    const head = dashed.exec(own[0] ?? '')
    if (!head) continue
    const keyColumn = head[0].length
    if (step === undefined) keyOffset = keyColumn - sibling.indent
    const nested = stepOf(own.slice(1), keyColumn)
    if (own.slice(1).some((line) => /^ */.exec(line)![0].length > keyColumn)) {
      step = nested
      break
    }
  }
  if (step === undefined) {
    step = stepOf(
      lines.filter((line) => !isBlank(line)),
      0,
    )
  }
  const own = dashed.exec(block[0]!)
  if (!own) return block
  const ownKey = own[0].length
  const ownStep = stepOf(block.slice(1), ownKey)
  if (ownKey === keyOffset && ownStep === step) return block
  const out = [`- ${' '.repeat(Math.max(keyOffset - 2, 0))}${block[0]!.slice(ownKey)}`]
  for (const line of block.slice(1)) {
    if (isBlank(line)) {
      out.push(line)
      continue
    }
    const indent = /^ */.exec(line)![0].length
    if (indent < ownKey) {
      out.push(line)
      continue
    }
    const rel = indent - ownKey
    const scaled = rel % ownStep === 0 ? (rel / ownStep) * step : rel
    out.push(`${' '.repeat(keyOffset + scaled)}${line.slice(indent)}`)
  }
  return out
}

/** Lines to put in: the snippet moved to the column of the list, with an empty line when the list uses them. */
function placeLines(
  text: string,
  list: Exclude<ReturnType<typeof listOf>, string>,
  index: number,
  block: string[],
): { at: number; lines: string[] } {
  const lines = linesOf(text)
  const eol = eolOf(text)
  const cr = eol === '\r\n' ? '\r' : ''
  const body = inStyleOf(block, text, list.siblings).map(
    (line) =>
      (isBlank(line) ? line : `${' '.repeat(list.indent)}${line}`) +
      (line.endsWith('\r') ? '' : cr),
  )
  const blank = separated(lines, list.siblings) ? [cr] : []
  const { siblings } = list
  if (siblings.length === 0) {
    if (list.owner) {
      // A new list at the end of the owner.
      const keyLine = `${' '.repeat(list.owner.indent + 2)}${list.sectionKey}:${cr}`
      return { at: list.owner.endLine, lines: [keyLine, ...body] }
    }
    return {
      at: lines.length >= 1 && isBlank(lines[lines.length - 1]!) ? lines.length - 1 : lines.length,
      lines: body,
    }
  }
  if (index >= siblings.length)
    return { at: siblings[siblings.length - 1]!.endLine, lines: [...blank, ...body] }
  return { at: siblings[index]!.startLine - 1, lines: [...body, ...blank] }
}

/** Puts a block (the text of one list item at column 0: `- name: …`) into a list. */
export function insertBlock(text: string, target: Target, snippet: string): OperationResult {
  const { blocks, error } = parseBlocks(text)
  if (error) return { ok: false, reason: error }
  const list = listOf(blocks, text, target)
  if (typeof list === 'string') return { ok: false, reason: list }
  const block = snippet.replace(/\r/g, '').trimEnd().split('\n')
  if (!block[0]?.startsWith('- ')) return { ok: false, reason: 'A block starts with "- ".' }
  const isRole = /^- (role:|\{\s*role:|[\w.-]+\s*$)/.test(block[0])
  if (isRole !== (target.section === 'roles'))
    return { ok: false, reason: 'Roles go into the list "roles", and only roles go there.' }
  const { at, lines } = placeLines(text, list, target.index, block)
  const all = linesOf(text)
  all.splice(at, 0, ...lines)
  return checked(text, joinLines(all))
}

/** The blocks of the list a block is in. */
function siblingsOf(blocks: readonly Block[], block: Block): Block[] {
  if (block.path.length <= 1) return [...blocks]
  const parent = locate(blocks, block.path.slice(0, -2))
  const key = block.path[block.path.length - 2]
  return parent?.sections.find((section) => section.key === key)?.blocks ?? []
}

/**
 * The lines of a block, from its comments to its last line, and the empty line that separates it
 * from its neighbour: the one after it when another block follows, else the one before it (the
 * way an insertion at that place adds them, so that insert and delete undo each other).
 */
function extent(
  lines: string[],
  blocks: readonly Block[],
  block: Block,
): { from: number; to: number } {
  const siblings = siblingsOf(blocks, block)
  const hasNext = siblings.indexOf(block) < siblings.length - 1
  let from = block.startLine - 1
  let to = block.endLine
  if (hasNext && to < lines.length && isBlank(lines[to]!)) to++
  else if (!hasNext && from > 0 && isBlank(lines[from - 1]!) && siblings.length > 1) from--
  return { from, to }
}

export function deleteBlock(text: string, path: Block['path']): OperationResult {
  const { blocks, error } = parseBlocks(text)
  if (error) return { ok: false, reason: error }
  const block = locate(blocks, path)
  if (!block) return { ok: false, reason: 'The block does not exist.' }
  const lines = linesOf(text)
  const { from, to } = extent(lines, blocks, block)
  lines.splice(from, to - from)
  return checked(text, joinLines(lines))
}

const startsInside = (outer: Block, inner: ReadonlyArray<string | number>): boolean =>
  inner.length >= outer.path.length && outer.path.every((part, index) => part === inner[index])

/** Moves a block to another place of the same text (also into another list, at another depth). */
export function moveBlock(text: string, from: Block['path'], target: Target): OperationResult {
  const { blocks, error } = parseBlocks(text)
  if (error) return { ok: false, reason: error }
  const moved = locate(blocks, from)
  if (!moved) return { ok: false, reason: 'The block does not exist.' }
  if (target.parent && startsInside(moved, target.parent))
    return { ok: false, reason: 'A block cannot be put into itself.' }
  if ((moved.type === 'role') !== (target.section === 'roles'))
    return { ok: false, reason: 'Roles go into the list "roles", and only roles go there.' }
  const list = listOf(blocks, text, target)
  if (typeof list === 'string') return { ok: false, reason: list }

  const lines = linesOf(text)
  // The text of the block, from its comments to its last line, with its `- ` at column 0.
  const plain = lines
    .slice(moved.startLine - 1, moved.endLine)
    .map((line) => shift(line, -moved.indent))
  // Where it goes, with the list as it is now: its own old place is not among the neighbours it is put next to.
  const wasAt = list.siblings.indexOf(moved)
  let index = target.index
  if (wasAt !== -1 && index > wasAt) index -= 1
  const siblings = list.siblings.filter((sibling) => sibling !== moved)
  if (
    siblings.length === 0 &&
    !list.owner &&
    target.parent === undefined &&
    blocks.length > 0 &&
    wasAt === 0
  )
    return { ok: true, text }
  const again = placeLines(text, { ...list, siblings }, index, plain)

  // Apply the later edit first, so the line numbers of the earlier one stay right.
  const removal = extent(lines, blocks, moved)
  const edits = [
    { at: again.at, remove: 0, add: again.lines },
    { at: removal.from, remove: removal.to - removal.from, add: [] as string[] },
  ].sort((x, y) => y.at - x.at)
  for (const edit of edits) lines.splice(edit.at, edit.remove, ...edit.add)
  return checked(text, joinLines(lines))
}

/** Puts blocks that stand next to each other in a list into a new `block:`. */
export function wrapInBlock(
  text: string,
  paths: ReadonlyArray<Block['path']>,
  name: string,
): OperationResult {
  const { blocks, error } = parseBlocks(text)
  if (error) return { ok: false, reason: error }
  const found = paths.map((path) => locate(blocks, path))
  if (found.length === 0 || found.some((block) => !block))
    return { ok: false, reason: 'A block does not exist.' }
  const items = found as Block[]
  if (items.some((block) => block.type === 'role'))
    return { ok: false, reason: 'A role cannot be put into a block.' }
  const first = items[0]!
  const parentPath = first.path.slice(0, -1)
  if (
    items.some(
      (block, index) =>
        !same(block.path.slice(0, -1), parentPath) ||
        block.path[block.path.length - 1] !== (first.path[first.path.length - 1] as number) + index,
    )
  )
    return {
      ok: false,
      reason: 'Only blocks that stand next to each other in one list can be wrapped.',
    }
  const lines = linesOf(text)
  const cr = eolOf(text) === '\r\n' ? '\r' : ''
  const last = items[items.length - 1]!
  const inner = lines.slice(first.startLine - 1, last.endLine).map((line) => shift(line, 4))
  const header = [
    `${' '.repeat(first.indent)}- name: ${JSON.stringify(name)}${cr}`,
    `${' '.repeat(first.indent + 2)}block:${cr}`,
  ]
  lines.splice(first.startLine - 1, last.endLine - first.startLine + 1, ...header, ...inner)
  return checked(text, joinLines(lines))
}

/* ---------- roles ---------- */

/**
 * Writes a role that is written short (`- nginx`, `- { role: nginx, port: 80 }`) out as a mapping
 * (`- role: nginx`, one key per line), so that its keys can be changed one by one. Another role
 * is left as it is.
 */
export function expandRole(text: string, path: Block['path']): OperationResult {
  const { blocks, error } = parseBlocks(text)
  if (error) return { ok: false, reason: error }
  const block = locate(blocks, path)
  if (!block || block.type !== 'role') return { ok: false, reason: 'That is no role.' }
  if (!block.compact) return { ok: true, text }
  const document = parseDocument(text)
  const node = document.getIn(path as Array<string | number>, true) as Node | undefined
  const value = node?.toJSON() as unknown
  const entries: Record<string, unknown> =
    typeof value === 'string' ? { role: value } : (value as Record<string, unknown>)
  const written = stringify(entries, { lineWidth: 0 }).replace(/\n$/, '').split('\n')
  const lines = linesOf(text)
  const cr = eolOf(text) === '\r\n' ? '\r' : ''
  const pad = ' '.repeat(block.indent)
  const out = written.map(
    (line, index) => (index === 0 ? `${pad}- ${line}` : `${pad}  ${line}`) + cr,
  )
  lines.splice(block.itemLine - 1, block.endLine - block.itemLine + 1, ...out)
  return checked(text, joinLines(lines))
}

/* ---------- one value ---------- */

const scalarText = (value: string | number | boolean): string => {
  if (typeof value === 'string' && /[\r\n]/.test(value)) return JSON.stringify(value)
  return stringify(value, { lineWidth: 0 }).replace(/\n$/, '')
}

/**
 * The mapping that a route of keys leads to, and the pair for its last key if there is one. A key on
 * the way whose value is empty (`ansible.builtin.ping:`) is reported as `emptyParent`: it can
 * take its first key.
 */
function walk(
  map: YAMLMap,
  route: readonly string[],
):
  | { map: YAMLMap; pair?: YAMLMap['items'][number]; emptyParent?: YAMLMap['items'][number] }
  | undefined {
  let current = map
  for (let i = 0; i < route.length; i++) {
    const pair = current.items.find(
      (candidate) => isScalar(candidate.key) && candidate.key.value === route[i],
    )
    if (i === route.length - 1) return pair ? { map: current, pair } : { map: current }
    if (pair && i === route.length - 2 && isEmpty(pair.value))
      return { map: current, emptyParent: pair }
    if (!pair || !isMap(pair.value) || pair.value.flow) return undefined
    current = pair.value
  }
  return undefined
}

const isEmpty = (node: unknown): boolean =>
  node === null ||
  node === undefined ||
  (isScalar(node) && (node.value === null || node.value === ''))

/** A new key as a line: at the end of its mapping, or as the first key under an empty parent. */
function addKey(
  text: string,
  found: NonNullable<ReturnType<typeof walk>>,
  key: string,
  written: string,
): OperationResult {
  const lines = linesOf(text)
  const cr = eolOf(text) === '\r\n' ? '\r' : ''
  if (found.emptyParent) {
    const parentKey = found.emptyParent.key as Node
    const keyLine = text.slice(0, parentKey.range![0]).split('\n').length
    const line = lines[keyLine - 1]!.replace(/\r$/, '')
    if (!/:\s*(#.*)?$/.test(line)) return { ok: false, reason: 'That parameter cannot be added.' }
    const column = parentKey.range![0] - (text.lastIndexOf('\n', parentKey.range![0] - 1) + 1)
    lines.splice(keyLine, 0, `${' '.repeat(column + 2)}${key}: ${written}${cr}`)
    return checked(text, joinLines(lines))
  }
  const owner = found.map
  const range = owner.range
  if (!range) return { ok: false, reason: 'The mapping has no place in the text.' }
  const firstKey = owner.items[0]!.key as Node
  const keyLine = text.slice(0, firstKey.range![0]).split('\n').length
  const column = firstKey.range![0] - (text.lastIndexOf('\n', firstKey.range![0] - 1) + 1)
  const lastOffset = Math.max(range[0], range[1] - 1)
  let lastLine = text.slice(0, lastOffset).split('\n').length
  while (lastLine > keyLine && isBlank(lines[lastLine - 1]!)) lastLine--
  lines.splice(lastLine, 0, `${' '.repeat(column)}${key}: ${written}${cr}`)
  return checked(text, joinLines(lines))
}

/**
 * Sets one value of a block: `['name']`, or `['ansible.builtin.copy', 'dest']` for a parameter.
 * An existing scalar is replaced character for character; a missing key is added as a line at the
 * end of its mapping. Only single values (text, number, true/false).
 */
export function setValue(
  text: string,
  path: Block['path'],
  route: readonly string[],
  value: string | number | boolean,
): OperationResult {
  const { blocks, error } = parseBlocks(text)
  if (error) return { ok: false, reason: error }
  const block = locate(blocks, path)
  if (!block || block.type === 'raw') return { ok: false, reason: 'That block cannot be changed.' }
  const document = parseDocument(text)
  const item = document.getIn(path as Array<string | number>, true) as Node | undefined
  if (!isMap(item)) return { ok: false, reason: 'The block is no mapping.' }
  const found = walk(item, route)
  if (!found) return { ok: false, reason: 'The parameter cannot be reached.' }
  const written = scalarText(value)
  if (found.pair) {
    const node = found.pair.value as Node | null
    if (!isScalar(node) || node.range === undefined || node.range === null)
      return { ok: false, reason: 'That value is not a single value.' }
    if (node.anchor || /^[|>]/.test(text.slice(node.range[0], node.range[0] + 1)))
      return { ok: false, reason: 'That value cannot be replaced as it stands.' }
    const [start, end] = node.range
    // The scalar's range ends at its last character (a trailing comment is not part of it).
    return checked(text, text.slice(0, start) + written + text.slice(end))
  }
  // A new key: a line at the end of the mapping, at the column of its other keys.
  return addKey(text, found, route[route.length - 1]!, written)
}

/**
 * Sets a list or a mapping as the value of a key, written in flow style (`[a, b]`, `{k: v}`), which
 * is always valid YAML. An existing value (of any kind) is replaced; a missing key is added.
 */
export function setStructured(
  text: string,
  path: Block['path'],
  route: readonly string[],
  value: unknown[] | Record<string, unknown>,
): OperationResult {
  const { blocks, error } = parseBlocks(text)
  if (error) return { ok: false, reason: error }
  const block = locate(blocks, path)
  if (!block || block.type === 'raw') return { ok: false, reason: 'That block cannot be changed.' }
  const document = parseDocument(text)
  const item = document.getIn(path as Array<string | number>, true) as Node | undefined
  if (!isMap(item)) return { ok: false, reason: 'The block is no mapping.' }
  const found = walk(item, route)
  if (!found) return { ok: false, reason: 'The parameter cannot be reached.' }
  const written = JSON.stringify(value)
  if (found.pair) {
    const node = found.pair.value as Node | null
    if (!node || node.range === undefined || node.range === null || node.anchor)
      return { ok: false, reason: 'That value cannot be replaced as it stands.' }
    const [start, end] = node.range
    // The range of a collection reaches over the line break (and empty lines) behind it: keep those.
    const tail = /\s*$/.exec(text.slice(start, end))![0]
    return checked(text, text.slice(0, start) + written + tail + text.slice(end))
  }
  return addKey(text, found, route[route.length - 1]!, written)
}

/** Removes one key (with its value) from a block, e.g. `['when']`. */
export function removeKey(
  text: string,
  path: Block['path'],
  route: readonly string[],
): OperationResult {
  const { blocks, error } = parseBlocks(text)
  if (error) return { ok: false, reason: error }
  const block = locate(blocks, path)
  if (!block || block.type === 'raw') return { ok: false, reason: 'That block cannot be changed.' }
  const document = parseDocument(text)
  const item = document.getIn(path as Array<string | number>, true) as Node | undefined
  if (!isMap(item)) return { ok: false, reason: 'The block is no mapping.' }
  const found = walk(item, route)
  if (!found?.pair) return { ok: false, reason: 'That key is not there.' }
  const key = found.pair.key as Node
  const value = found.pair.value as Node | null
  const lines = linesOf(text)
  const first = text.slice(0, key.range![0]).split('\n').length
  const endOffset = value?.range ? Math.max(key.range![0], value.range[1] - 1) : key.range![1]
  let last = text.slice(0, endOffset).split('\n').length
  while (last > first && isBlank(lines[last - 1]!)) last--
  // Not the line of the `- ` that also holds the first key: that key is replaced by the next one.
  if (lines[first - 1]!.trimStart().startsWith('- '))
    return { ok: false, reason: 'The first key of a block cannot be removed here.' }
  lines.splice(first - 1, last - first + 1)
  return checked(text, joinLines(lines))
}

export { findBlock }
