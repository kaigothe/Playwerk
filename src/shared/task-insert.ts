import { parseDocument } from 'yaml'

/*
 * Putting a task from the module explorer into a YAML file: which example to take, and where
 * and how deep to put it.
 */

export interface SnippetOption {
  name: string
  required: boolean
  default?: string | undefined
}

const indentOf = (line: string): number => /^ */.exec(line)![0].length
const isBlank = (line: string): boolean => line.trim() === ''
const isComment = (line: string): boolean => line.trimStart().startsWith('#')

/** Is this text one YAML list with one entry that is a mapping (one task)? */
function isOneTask(text: string): boolean {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) return false
  const value: unknown = doc.toJS()
  return (
    Array.isArray(value) && value.length === 1 && typeof value[0] === 'object' && value[0] !== null
  )
}

const dedent = (lines: string[], by: number): string[] =>
  lines.map((line) => (isBlank(line) ? '' : line.slice(Math.min(by, indentOf(line)))))

/** The first task of the lines of an EXAMPLES block, with the comment lines right above it, at indent 0. */
function firstTask(lines: string[]): string[] | undefined {
  const start = lines.findIndex((line) => /^\s*- \S/.test(line))
  if (start === -1) return undefined
  const base = indentOf(lines[start]!)
  let end = start + 1
  while (end < lines.length) {
    const line = lines[end]!
    if (!isBlank(line)) {
      const indent = indentOf(line)
      if (
        indent < base ||
        (indent === base && (line.trimStart().startsWith('- ') || isComment(line)))
      )
        break
    }
    end++
  }
  let from = start
  while (from > 0 && isComment(lines[from - 1]!) && indentOf(lines[from - 1]!) === base) from--
  const block = lines.slice(from, end)
  while (block.length > 0 && isBlank(block.at(-1)!)) block.pop()
  return dedent(block, base)
}

/** If the block is a play (it has `tasks:`), the first task in it; else the block. */
function taskOfBlock(block: string[]): string[] | undefined {
  const play = block.findIndex((line) => /^\s+(tasks|pre_tasks|post_tasks):\s*$/.test(line))
  if (play === -1)
    return /^- (hosts|import_playbook):/.test(block.find((l) => /^- /.test(l)) ?? '')
      ? undefined
      : block
  const rest = block.slice(play + 1)
  return firstTask(rest)
}

/** A text as a YAML value: plain when that is safe, else in double quotes. */
function yamlScalar(text: string): string {
  return /^[\w(][^:#]*$/.test(text) && !/\s$/.test(text) ? text : JSON.stringify(text)
}

/** A task made from the module and its required parameters, when the documentation has no usable example. */
export function skeletonTask(
  fqcn: string,
  short: string,
  options: readonly SnippetOption[],
): string {
  const required = options.filter((option) => option.required).slice(0, 8)
  const lines = [`- name: ${yamlScalar(short.replace(/[\r\n]+/g, ' ').trim() || fqcn)}`]
  lines.push(`  ${fqcn}:`)
  for (const option of required) lines.push(`    ${option.name}: ${option.default ?? ''}`.trimEnd())
  return lines.join('\n')
}

/**
 * The task to insert for a module: the first example of its documentation (the comment lines
 * above it with it), moved to indent 0; when there is none that is a single task, one made
 * from the module's required parameters.
 */
export function exampleTask(
  examples: string,
  fqcn: string,
  short: string,
  options: readonly SnippetOption[],
): string {
  const lines = examples.replace(/\r/g, '').split('\n')
  const block = firstTask(lines)
  const task = block ? taskOfBlock(block) : undefined
  if (task) {
    const text = task.join('\n')
    if (
      isOneTask(
        text
          .split('\n')
          .filter((line) => !isComment(line))
          .join('\n'),
      )
    )
      return text
  }
  return skeletonTask(fqcn, short, options)
}

/* ---------- where it goes ---------- */

export interface InsertPlan {
  /** 1-based line in front of which the text goes; past the last line when `atEnd`. */
  line: number
  /** Ends with a line break, except at the end of a text without one. */
  text: string
  /** Put it after the last line of the file (the text then starts with a line break). */
  atEnd: boolean
  /** The line of the first line of the task, after the insertion. */
  firstLine: number
}

const TASK_KEYS = new Set([
  'tasks',
  'pre_tasks',
  'post_tasks',
  'handlers',
  'block',
  'rescue',
  'always',
])
const KEY = /^\s*(?:-\s+)?([\w.-]+):(?:\s|$)/

/** The key of the nearest line above `index` that is less indented than `indent`. */
function parentKey(lines: string[], index: number, indent: number): string | undefined {
  for (let k = index - 1; k >= 0; k--) {
    const line = lines[k]!
    if (isBlank(line) || isComment(line) || indentOf(line) >= indent) continue
    return KEY.exec(line)?.[1]
  }
  return undefined
}

/** Does this list item start a play (`hosts:` in it) rather than a task? */
function isPlay(lines: string[], index: number): boolean {
  const indent = indentOf(lines[index]!)
  for (let k = index; k < lines.length; k++) {
    const line = lines[k]!
    if (k > index && !isBlank(line) && indentOf(line) <= indent) break
    if (
      /^\s*(?:-\s+)?(hosts|import_playbook):/.test(line) &&
      (k === index || indentOf(line) === indent + 2)
    )
      return true
  }
  return false
}

const isTaskItem = (lines: string[], index: number): boolean => {
  const line = lines[index]!
  if (!/^\s*- /.test(line)) return false
  const indent = indentOf(line)
  const parent = parentKey(lines, index, indent)
  if (parent !== undefined) return TASK_KEYS.has(parent) && !isPlay(lines, index)
  // No key above: the top-level list of a file; plays are not tasks, the entries of a role's task file are.
  return indent === 0 && !isPlay(lines, index)
}

/** The task item (line index) that holds line `index`, if the line is part of one. */
function enclosingTask(lines: string[], index: number): number | undefined {
  for (let k = index; k >= 0; k--) {
    const line = lines[k]!
    if (isBlank(line) || isComment(line)) continue
    if (/^\s*- /.test(line) && isTaskItem(lines, k)) {
      const indent = indentOf(line)
      // Everything between the item and the line is part of the item (deeper), or empty.
      for (let j = k + 1; j <= index; j++) {
        const between = lines[j]!
        if (!isBlank(between) && !isComment(between) && indentOf(between) <= indent)
          return undefined
      }
      return k
    }
  }
  return undefined
}

/** The last line of the task that starts at `index`: before the next line that is not deeper. */
function endOfTask(lines: string[], index: number): number {
  const indent = indentOf(lines[index]!)
  let end = index
  for (let k = index + 1; k < lines.length; k++) {
    const line = lines[k]!
    if (isBlank(line)) continue
    if (indentOf(line) <= indent && !(isComment(line) && indentOf(line) > indent)) break
    end = k
  }
  return end
}

function nextContent(lines: string[], from: number): number | undefined {
  for (let k = from; k < lines.length; k++)
    if (!isBlank(lines[k]!) && !isComment(lines[k]!)) return k
  return undefined
}

/**
 * Plans where `snippet` (a task at indent 0) goes in `text` for a cursor on `cursorLine` (1-based):
 *  - on an empty line: there, as a sibling of the task above it (or the first one under `tasks:`);
 *  - on a line of a task: after that task, with an empty line in between;
 *  - on `tasks:` (or `handlers:`): as the first task;
 *  - elsewhere in the file: below the line, at its indent.
 */
export function planTaskInsert(text: string, cursorLine: number, snippet: string): InsertPlan {
  const lines = text.replace(/\r/g, '').split('\n')
  // A text that ends with a line break has an empty last "line" that is no line of its own.
  const hasFinalBreak = lines.length > 1 && lines.at(-1) === ''
  const count = hasFinalBreak ? lines.length - 1 : lines.length
  const cursor = Math.min(Math.max(cursorLine, 1), Math.max(count, 1)) - 1
  const content = snippet.replace(/\r/g, '').trimEnd().split('\n')

  const shifted = (indent: number) =>
    content.map((line) => (line === '' ? '' : ' '.repeat(indent) + line))

  let indent = 0
  let before = cursor // index of the line the text goes in front of
  let blankBefore = false
  let blankAfter = false

  const asChildOf = (key: number) => {
    const next = nextContent(lines, key + 1)
    indent =
      next !== undefined && next < count && indentOf(lines[next]!) > indentOf(lines[key]!)
        ? indentOf(lines[next]!)
        : indentOf(lines[key]!) + 2
    before = key + 1
    blankAfter =
      next !== undefined &&
      next < count &&
      /^\s*- /.test(lines[next]!) &&
      indentOf(lines[next]!) === indent
  }

  const line = lines[cursor] ?? ''
  if (count === 0 || (count === 1 && isBlank(lines[0]!))) {
    indent = 0
    before = 0
  } else if (isBlank(line)) {
    let p = cursor - 1
    while (p >= 0 && (isBlank(lines[p]!) || isComment(lines[p]!))) p--
    const key = p >= 0 ? KEY.exec(lines[p]!)?.[1] : undefined
    if (
      p >= 0 &&
      key !== undefined &&
      TASK_KEYS.has(key) &&
      /:\s*$/.test(lines[p]!) &&
      !/^\s*- /.test(lines[p]!)
    ) {
      asChildOf(p)
      before = cursor
    } else {
      const task = p >= 0 ? enclosingTask(lines, p) : undefined
      indent = task !== undefined ? indentOf(lines[task]!) : p >= 0 ? indentOf(line) : 0
      before = cursor
      blankBefore = p >= 0 && cursor > 0 && !isBlank(lines[cursor - 1]!)
    }
  } else if (
    KEY.test(line) &&
    TASK_KEYS.has(KEY.exec(line)![1]!) &&
    /:\s*$/.test(line) &&
    !/^\s*- /.test(line)
  ) {
    asChildOf(cursor)
  } else {
    const task = enclosingTask(lines, cursor)
    if (task !== undefined) {
      indent = indentOf(lines[task]!)
      const end = endOfTask(lines, task)
      before = end + 1
      blankBefore = true
      blankAfter = before < count && !isBlank(lines[before]!)
    } else {
      indent = indentOf(line)
      before = cursor + 1
    }
  }

  const body = [...(blankBefore ? [''] : []), ...shifted(indent), ...(blankAfter ? [''] : [])]
  const first = before + 1 + (blankBefore ? 1 : 0)
  if (before >= count && !hasFinalBreak) {
    // The text ends without a line break: start a new line, and leave the end as it was.
    return { line: count, text: `\n${body.join('\n')}`, atEnd: true, firstLine: first + 1 }
  }
  return { line: before + 1, text: `${body.join('\n')}\n`, atEnd: false, firstLine: first }
}
