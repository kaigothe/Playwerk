import {
  isAlias,
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  type Node,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml'

/*
 * The block model of a playbook or a task file: plays, tasks, blocks, handlers, includes, and
 * "raw" blocks for everything else. It only READS the text (positions in lines), and every
 * change made through `operations.ts` is a change of lines in the text: what is not touched
 * stays byte for byte as it was, with its comments.
 */

export type BlockType = 'play' | 'task' | 'block' | 'handler' | 'include' | 'role' | 'raw'

/** The list of a play or block that holds blocks of its own. */
export interface Section {
  /** `roles`, `tasks`, `pre_tasks`, `post_tasks`, `handlers`, or for a block `block`, `rescue`, `always`. */
  key: string
  /** 1-based line of the key. */
  line: number
  blocks: Block[]
}

export interface Block {
  /** Stable while the text is edited: see `reconcile`. */
  id: string
  type: BlockType
  /** Where the block is in the document: `[0, 'tasks', 2]`. */
  path: Array<string | number>
  /** 1-based first line, with the comment lines directly above it. */
  startLine: number
  /** 1-based line of the `- `. */
  itemLine: number
  /** 1-based last line of the block's own text (empty lines after it do not count). */
  endLine: number
  /** Column (0-based) of the `- `. */
  indent: number
  /** The `name:` of a play, task or block. */
  name?: string
  /** The module of a task, handler or include (`ansible.builtin.copy`). */
  module?: string
  sections: Section[]
  /** For a raw block: why it is not taken apart. */
  rawReason?: string
  /** A role written short (`- nginx` or `- { role: nginx, port: 80 }`): it is written out as a mapping before it is changed. */
  compact?: boolean
  /** For a play: its `hosts` and `become`, for the card. */
  hosts?: string
  become?: boolean
  /** For a role: its `when`, and the variables it is given (name and value as text), for the card. */
  when?: string
  variables?: Array<[string, string]>
}

export interface BlockDocument {
  blocks: Block[]
  /** The text is no valid YAML (the blocks are empty), with the first error. */
  error?: string
}

/** Keys of a task that are not its module. */
const TASK_KEYWORDS = new Set([
  'name',
  'when',
  'loop',
  'with_items',
  'with_dict',
  'with_fileglob',
  'with_first_found',
  'until',
  'retries',
  'delay',
  'register',
  'notify',
  'tags',
  'become',
  'become_user',
  'become_method',
  'delegate_to',
  'run_once',
  'ignore_errors',
  'ignore_unreachable',
  'changed_when',
  'failed_when',
  'check_mode',
  'diff',
  'no_log',
  'vars',
  'environment',
  'connection',
  'args',
  'listen',
  'loop_control',
  'throttle',
  'timeout',
  'any_errors_fatal',
  'module_defaults',
  'collections',
  'async',
  'poll',
  'remote_user',
  'port',
  'debugger',
  'delegate_facts',
  'local_action',
])
const INCLUDES = new Set([
  'include_tasks',
  'import_tasks',
  'include_role',
  'import_role',
  'include_vars',
  'import_playbook',
  'include',
  'ansible.builtin.include_tasks',
  'ansible.builtin.import_tasks',
  'ansible.builtin.include_role',
  'ansible.builtin.import_role',
  'ansible.builtin.include_vars',
  'ansible.builtin.import_playbook',
])
/** Keys of a role entry that are not variables of the role. */
export const ROLE_KEYWORDS = new Set([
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

const PLAY_LISTS = ['pre_tasks', 'roles', 'tasks', 'post_tasks', 'handlers']
const BLOCK_LISTS = ['block', 'rescue', 'always']

interface Context {
  lines: string[]
  lineOf: (offset: number) => number
}

const keyText = (key: unknown): string | undefined =>
  isScalar(key) && typeof key.value === 'string' ? key.value : undefined

/** The first line of the item's text and its last, from the node's range. */
function span(node: Node, context: Context): { first: number; last: number } {
  const range = node.range!
  let first = context.lineOf(range[0])
  // With an anchor or a tag after the `- `, the node starts on the next line: the dash is above.
  while (first > 1 && !/^\s*-(\s|$)/.test(context.lines[first - 1]!)) first--
  let last = context.lineOf(Math.max(range[0], range[1] - 1))
  // The range may reach into the empty lines after the item.
  while (last > first && context.lines[last - 1]!.trim() === '') last--
  return { first, last }
}

const indentOfLine = (line: string): number => /^ */.exec(line)![0].length

/** Comment lines directly above (no empty line between) belong to the block. */
function withLeadingComments(first: number, context: Context): number {
  let start = first
  while (start > 1 && /^\s*#/.test(context.lines[start - 2]!)) start--
  return start
}

function rawReasonOf(item: Node): string | undefined {
  if (!isMap(item)) return 'not a mapping'
  if (item.flow) return 'flow style'
  if (item.anchor || item.items.some((pair) => isAlias(pair.value) || keyText(pair.key) === '<<'))
    return 'anchor or alias'
  if (item.items.length === 0) return 'empty'
  return undefined
}

/**
 * An entry of a play's `roles:` list: a name (`- nginx`), or a mapping with `role:` (or the older
 * `name:`) and the role's variables, in block or flow style. Anchors and aliases stay raw.
 */
function roleOf(
  node: Node,
):
  | { name: string; compact: boolean; when?: string; variables?: Array<[string, string]> }
  | undefined {
  if (isScalar(node)) {
    return typeof node.value === 'string' && !node.anchor
      ? { name: node.value, compact: true }
      : undefined
  }
  if (!isMap(node) || node.anchor) return undefined
  if (node.items.some((pair) => isAlias(pair.value) || keyText(pair.key) === '<<')) return undefined
  const named = (key: string) => {
    const value = node.items.find((pair) => keyText(pair.key) === key)?.value
    return isScalar(value) && typeof value.value === 'string' ? value.value : undefined
  }
  const name = named('role') ?? named('name')
  if (!name) return undefined
  const data = node.toJSON() as Record<string, unknown>
  const show = (value: unknown): string =>
    typeof value === 'string' ? value : JSON.stringify(value)
  const variables: Array<[string, string]> = Object.entries(data)
    .filter(([key]) => !ROLE_KEYWORDS.has(key))
    .map(([key, value]) => [key, show(value)])
  const under = data['vars']
  if (under && typeof under === 'object' && !Array.isArray(under)) {
    for (const [key, value] of Object.entries(under)) variables.push([key, show(value)])
  }
  const when = data['when']
  return {
    name,
    compact: node.flow === true,
    ...(when !== undefined && { when: show(when) }),
    ...(variables.length > 0 && { variables }),
  }
}

function typeOf(
  map: YAMLMap,
  inHandlers: boolean,
  parentIsPlayList: boolean,
): { type: BlockType; module?: string } {
  const keys = map.items.map((pair) => keyText(pair.key))
  if (parentIsPlayList && keys.some((key) => key === 'hosts' || key === 'import_playbook')) {
    return keys.includes('import_playbook')
      ? { type: 'include', module: 'import_playbook' }
      : { type: 'play' }
  }
  if (keys.includes('block')) return { type: 'block' }
  const module = keys.find(
    (key) => key !== undefined && !TASK_KEYWORDS.has(key) && !/^with_/.test(key),
  )
  if (module && INCLUDES.has(module)) return { type: 'include', module }
  return { type: inHandlers ? 'handler' : 'task', ...(module && { module }) }
}

function sectionsOf(
  map: YAMLMap,
  keys: string[],
  context: Context,
  path: Array<string | number>,
  handlers: boolean,
): Section[] {
  const sections: Section[] = []
  for (const pair of map.items) {
    const key = keyText(pair.key)
    if (key === undefined || !keys.includes(key) || !isSeq(pair.value) || pair.value.flow) continue
    const keyNode = pair.key as Node
    sections.push({
      key,
      line: context.lineOf(keyNode.range![0]),
      blocks: blocksOfSeq(
        pair.value,
        context,
        [...path, key],
        handlers || key === 'handlers',
        false,
        key === 'roles',
      ),
    })
  }
  return sections
}

function blocksOfSeq(
  seq: YAMLSeq,
  context: Context,
  path: Array<string | number>,
  inHandlers: boolean,
  playList: boolean,
  roles = false,
): Block[] {
  return seq.items.map((item, index): Block => {
    const node = item as Node
    const { first, last } = span(node, context)
    const itemPath = [...path, index]
    const base = {
      id: '',
      path: itemPath,
      startLine: withLeadingComments(first, context),
      itemLine: first,
      endLine: last,
      indent: indentOfLine(context.lines[first - 1]!),
    }
    if (roles) {
      const role = roleOf(node)
      if (role)
        return {
          ...base,
          type: 'role',
          name: role.name,
          sections: [],
          ...(role.compact && { compact: true }),
          ...(role.when !== undefined && { when: role.when }),
          ...(role.variables && { variables: role.variables }),
        }
      return { ...base, type: 'raw', sections: [], rawReason: 'role with an anchor or no name' }
    }
    const reason = rawReasonOf(node)
    if (reason !== undefined) return { ...base, type: 'raw', sections: [], rawReason: reason }
    const map = node as YAMLMap
    const { type, module } = typeOf(map, inHandlers, playList)
    const name = map.items.find((pair) => keyText(pair.key) === 'name')?.value
    const valueOf = (key: string) => map.items.find((pair) => keyText(pair.key) === key)?.value
    const hosts = valueOf('hosts')
    const become = valueOf('become')
    return {
      ...base,
      type,
      ...(type === 'play' &&
        isScalar(hosts) &&
        hosts.value !== null && { hosts: String(hosts.value) }),
      ...(type === 'play' &&
        isScalar(become) &&
        typeof become.value === 'boolean' && { become: become.value }),
      ...(isScalar(name) && typeof name.value === 'string' && { name: name.value }),
      ...(module && { module }),
      sections:
        type === 'play'
          ? sectionsOf(map, PLAY_LISTS, context, itemPath, inHandlers)
          : type === 'block'
            ? sectionsOf(map, BLOCK_LISTS, context, itemPath, inHandlers)
            : [],
    }
  })
}

/**
 * The blocks of a text. A playbook is a list of plays; a task file is a list of tasks. A text that
 * is no valid YAML (while the user types) has no blocks and says why.
 */
export function parseBlocks(text: string): BlockDocument {
  const lineCounter = new LineCounter()
  const document = parseDocument(text, { lineCounter, keepSourceTokens: false })
  if (document.errors.length > 0)
    return { blocks: [], error: document.errors[0]!.message.split('\n')[0]! }
  const root = document.contents
  if (!root) return { blocks: [] }
  if (!isSeq(root) || root.flow)
    return { blocks: [], error: 'The top level is no list of plays or tasks.' }
  const context: Context = {
    lines: text.replace(/\r\n/g, '\n').split('\n'),
    lineOf: (offset) => lineCounter.linePos(offset).line,
  }
  const blocks = blocksOfSeq(root, context, [], false, true)
  // A task file (the entries are tasks, not plays) has no `playList` meaning for `hosts`: it is the same walk.
  assignInitialIds(blocks)
  return { blocks }
}

let nextId = 1
function assignInitialIds(blocks: Block[]): void {
  for (const block of blocks) {
    block.id = `b${nextId++}`
    for (const section of block.sections) assignInitialIds(section.blocks)
  }
}

/** Every block of the tree, in the order of the text. */
export function flatBlocks(blocks: readonly Block[]): Block[] {
  return blocks.flatMap((block) => [
    block,
    ...block.sections.flatMap((section) => flatBlocks(section.blocks)),
  ])
}

/** The block with an id, or undefined. */
export function findBlock(blocks: readonly Block[], id: string): Block | undefined {
  return flatBlocks(blocks).find((block) => block.id === id)
}

const signature = (block: Block): string =>
  `${block.type}|${block.name ?? ''}|${block.module ?? ''}`

/**
 * Gives the blocks of a new reading of the text the ids of the old reading, so a block keeps its id
 * while the text around it is edited: inside each list the blocks are matched by what they are
 * (type, name, module) with the longest common run, and the ones in between by position when
 * they are the same kind. New blocks get new ids.
 */
export function reconcile(previous: readonly Block[], next: Block[]): void {
  const a = previous.map(signature)
  const b = next.map(signature)
  // Longest common subsequence of the signatures.
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i]![j] =
        a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
  const matched = new Map<number, number>()
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) matched.set(j++, i++)
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++
    else j++
  }
  // What is left: the same kind of block somewhere else (it moved), then the same kind at the same place (it was edited).
  const taken = new Set(matched.values())
  for (let k = 0; k < next.length; k++) {
    if (matched.has(k)) continue
    const moved = previous.findIndex((old, index) => !taken.has(index) && signature(old) === b[k])
    if (moved !== -1) {
      matched.set(k, moved)
      taken.add(moved)
    }
  }
  for (let k = 0; k < next.length; k++) {
    const old = previous[k]
    if (matched.has(k) || !old || taken.has(k) || old.type !== next[k]!.type) continue
    matched.set(k, k)
    taken.add(k)
  }
  next.forEach((block, index) => {
    const old = matched.has(index) ? previous[matched.get(index)!] : undefined
    block.id = old ? old.id : `b${nextId++}`
    for (const section of block.sections) {
      const oldSection = old?.sections.find((candidate) => candidate.key === section.key)
      reconcile(oldSection?.blocks ?? [], section.blocks)
    }
  })
}
