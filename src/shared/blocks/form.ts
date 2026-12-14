import { isMap, isScalar, parse, parseDocument, stringify, type Node } from 'yaml'
import type { DocOption } from '../modules'
import { parseBlocks, type Block } from './model'
import { removeKey, setStructured, setValue, type OperationResult } from './operations'

/*
 * Forms for the building-block view: which fields a module's parameters make, how a value in the
 * YAML is shown in a field, and how what is typed in a field is written back with the operations
 * of `operations.ts`. Pure, so that it is tested without a window.
 */

export type FieldKind =
  'text' | 'bool' | 'int' | 'float' | 'choice' | 'list' | 'dict' | 'path' | 'raw'

export interface FormField {
  /** The key in the YAML. */
  name: string
  kind: FieldKind
  required: boolean
  /** What the documentation gives as the default (shown as a hint, never written). */
  default?: string | undefined
  choices: string[]
  aliases: string[]
  /** The first line of the documentation, plain text. */
  hint: string
  /** For a list: the type of its entries. */
  elements?: string | undefined
  /** For a choice: other values may be typed, too. */
  free?: boolean | undefined
  /** For a text: a whole number is written as a number (`serial: 2`), anything else as text (`30%`). */
  typed?: boolean | undefined
}

const kindOf = (type: string | undefined, choices: string[]): FieldKind => {
  if (choices.length > 0 && (type === undefined || type === 'str')) return 'choice'
  switch (type) {
    case 'bool':
    case 'boolean':
      return 'bool'
    case 'int':
    case 'integer':
      return 'int'
    case 'float':
      return 'float'
    case 'list':
      return 'list'
    case 'dict':
    case 'dictionary':
      return 'dict'
    case 'path':
    case 'filename':
      return 'path'
    case 'raw':
    case 'any':
      return 'raw'
    default:
      return 'text'
  }
}

/** Markdown of the documentation → one plain line (links, formatting codes and quotes removed). */
function plain(lines: string[]): string {
  const first = lines[0] ?? ''
  return first
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]|\bO\(|\bC\(|\bI\(|\bV\(|\bM\(|\)/g, '')
    .trim()
}

/** The fields of a module's parameters: required first, then in the order of the documentation. */
export function fieldsOf(options: DocOption[]): FormField[] {
  const fields = options.map((option): FormField => ({
    name: option.name,
    kind: kindOf(option.type, option.choices),
    required: option.required,
    default: option.default,
    choices: option.choices,
    aliases: option.aliases,
    hint: plain(option.description),
    elements: option.elements,
  }))
  return [...fields.filter((field) => field.required), ...fields.filter((field) => !field.required)]
}

const word = (name: string, kind: FieldKind, hint = ''): FormField => ({
  name,
  kind,
  required: false,
  choices: [],
  aliases: [],
  hint,
})

/** The keywords every task can have (M4-02.4). */
export const TASK_FIELDS: FormField[] = [
  word('name', 'text'),
  word('when', 'text'),
  word('loop', 'list'),
  word('become', 'bool'),
  word('tags', 'list'),
  word('notify', 'list'),
  word('register', 'text'),
]

/* ---------- plays (M8-09) ---------- */

export type PlayGroup = 'general' | 'access' | 'flow' | 'check' | 'vars' | 'advanced'
export const PLAY_GROUPS: PlayGroup[] = ['general', 'access', 'flow', 'check', 'vars', 'advanced']

export interface PlayField extends FormField {
  group: PlayGroup
}

const playWord = (
  name: string,
  kind: FieldKind,
  group: PlayGroup,
  extra: {
    choices?: string[]
    default?: string
    free?: boolean
    elements?: string
    typed?: boolean
  } = {},
): PlayField => ({
  name,
  kind,
  group,
  required: false,
  choices: extra.choices ?? [],
  aliases: [],
  hint: '',
  default: extra.default,
  free: extra.free,
  elements: extra.elements,
  typed: extra.typed,
})

/** The keywords of a play the form offers, in groups; the defaults are only shown, never written. */
export const PLAY_FIELDS: PlayField[] = [
  playWord('name', 'text', 'general'),
  playWord('hosts', 'text', 'general'),
  playWord('become', 'bool', 'general', { default: 'false' }),
  playWord('become_user', 'text', 'general', { default: 'root' }),
  playWord('gather_facts', 'bool', 'general', { default: 'true' }),
  playWord('tags', 'list', 'general'),
  playWord('become_method', 'choice', 'access', {
    choices: ['sudo', 'su', 'doas', 'runas'],
    free: true,
    default: 'sudo',
  }),
  playWord('remote_user', 'text', 'access'),
  playWord('connection', 'text', 'access', { default: 'ssh' }),
  playWord('port', 'int', 'access', { default: '22' }),
  playWord('timeout', 'int', 'access'),
  playWord('serial', 'text', 'flow', { typed: true }),
  playWord('strategy', 'choice', 'flow', {
    choices: ['linear', 'free', 'host_pinned'],
    default: 'linear',
  }),
  playWord('order', 'choice', 'flow', {
    choices: ['inventory', 'reverse_inventory', 'sorted', 'reverse_sorted', 'shuffle'],
    default: 'inventory',
  }),
  playWord('max_fail_percentage', 'int', 'flow'),
  playWord('any_errors_fatal', 'bool', 'flow', { default: 'false' }),
  playWord('force_handlers', 'bool', 'flow', { default: 'false' }),
  playWord('ignore_unreachable', 'bool', 'flow', { default: 'false' }),
  playWord('throttle', 'int', 'flow'),
  playWord('check_mode', 'bool', 'check'),
  playWord('diff', 'bool', 'check'),
  playWord('vars', 'dict', 'vars'),
  playWord('vars_files', 'list', 'vars'),
  playWord('environment', 'dict', 'advanced'),
  playWord('module_defaults', 'dict', 'advanced'),
  playWord('collections', 'list', 'advanced'),
]

/** The parts of a play that are its flow, not its properties. */
export const PLAY_SECTIONS: ReadonlySet<string> = new Set([
  'tasks',
  'handlers',
  'roles',
  'pre_tasks',
  'post_tasks',
])

export interface PlayValues {
  /** The keys of `PLAY_FIELDS` the play has, as plain values. */
  known: Record<string, unknown>
  /** The other keys of the play, which the form does not know (no sections), as plain values. */
  others: Record<string, unknown>
}

/** What a play has: its keywords from the form's list, and the others. */
export function playValues(text: string, block: Block): PlayValues | undefined {
  if (block.type !== 'play') return undefined
  const document = parseDocument(text)
  const item = document.getIn(block.path as Array<string | number>, true) as Node | undefined
  if (!isMap(item)) return undefined
  const names = new Set(PLAY_FIELDS.map((field) => field.name))
  const known: Record<string, unknown> = {}
  const others: Record<string, unknown> = {}
  for (const pair of item.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string') continue
    const key = pair.key.value
    if (PLAY_SECTIONS.has(key)) continue
    const value = (pair.value as { toJSON?: () => unknown } | null)?.toJSON?.() ?? pair.value
    if (names.has(key)) known[key] = value
    else others[key] = value
  }
  return { known, others }
}

/** Whether a value of `become` (or another switch) counts as on: true, or Jinja that may be. */
export const isOn = (value: unknown): boolean =>
  value === true ||
  value === 'true' ||
  value === 'yes' ||
  (typeof value === 'string' && isJinja(value))

export const isJinja = (value: string): boolean => /\{\{|\{%/.test(value)

/** What a task has: its module, the module's parameters, and its keywords, as plain values. */
export interface TaskValues {
  module: string | undefined
  /** The module's parameters; a free-form module (`command: ls`) has the text as `freeForm`. */
  params: Record<string, unknown>
  freeForm: string | undefined
  keywords: Record<string, unknown>
}

export function taskValues(text: string, block: Block): TaskValues | undefined {
  if (block.type === 'raw' || block.type === 'play') return undefined
  const document = parseDocument(text)
  const item = document.getIn(block.path as Array<string | number>, true) as Node | undefined
  if (!isMap(item)) return undefined
  const keywords: Record<string, unknown> = {}
  let params: Record<string, unknown> = {}
  let freeForm: string | undefined
  for (const pair of item.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string') continue
    const key = pair.key.value
    const value = (pair.value as { toJSON?: () => unknown } | null)?.toJSON?.() ?? pair.value
    if (key === block.module) {
      if (typeof value === 'object' && value !== null && !Array.isArray(value))
        params = value as Record<string, unknown>
      else if (value !== null && value !== undefined) freeForm = String(value)
    } else {
      keywords[key] = value
    }
  }
  return { module: block.module, params, freeForm, keywords }
}

/** The key under which a field's value stands in the given values (its name, or an alias). */
export function keyFor(field: FormField, values: Record<string, unknown>): string {
  if (field.name in values) return field.name
  return field.aliases.find((alias) => alias in values) ?? field.name
}

/** A value of the YAML as the text of its field. */
export function displayValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (Array.isArray(value))
    return value
      .map((entry) =>
        typeof entry === 'object' && entry !== null ? JSON.stringify(entry) : String(entry),
      )
      .join('\n')
  if (typeof value === 'object') return stringify(value, { flow: true, lineWidth: 0 }).trim()
  return String(value)
}

export type FieldProblem = 'required' | 'number' | 'choice' | 'dict'

/** What is wrong with the text of a field, if anything. A field with Jinja in it is not checked. */
export function validateInput(field: FormField, raw: string): FieldProblem | undefined {
  const value = raw.trim()
  if (value === '') return field.required ? 'required' : undefined
  if (isJinja(value)) return undefined
  if (field.kind === 'int' && !/^[+-]?\d+$/.test(value)) return 'number'
  if (field.kind === 'float' && !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(value))
    return 'number'
  if (
    field.kind === 'choice' &&
    !field.free &&
    field.choices.length > 0 &&
    !field.choices.includes(value)
  )
    return 'choice'
  if (field.kind === 'dict') {
    try {
      const parsed: unknown = parse(value)
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return 'dict'
    } catch {
      return 'dict'
    }
  }
  return undefined
}

/** Problems of all fields of a task: field name → problem. */
export function taskProblems(
  fields: FormField[],
  values: Record<string, unknown>,
): Record<string, FieldProblem> {
  const problems: Record<string, FieldProblem> = {}
  for (const field of fields) {
    const key = keyFor(field, values)
    const problem = validateInput(field, displayValue(values[key]))
    if (problem) problems[field.name] = problem
  }
  return problems
}

const entryOf = (line: string, elements: string | undefined): string | number => {
  const text = line.trim()
  if ((elements === 'int' || elements === 'integer') && /^[+-]?\d+$/.test(text)) return Number(text)
  return text
}

/**
 * Writes what was typed into a field into the text. An empty field removes the key; a field with
 * Jinja keeps it as text whatever the type; a number or choice that does not fit is refused.
 */
export function applyField(
  text: string,
  path: Block['path'],
  route: readonly string[],
  field: FormField,
  raw: string,
  present: boolean,
): OperationResult {
  const value = raw.trim()
  if (value === '') return present ? removeKey(text, path, route) : { ok: true, text }
  const problem = validateInput(field, raw)
  if (problem && problem !== 'required') return { ok: false, reason: problem }
  if (field.typed && /^[+-]?\d+$/.test(value)) return setValue(text, path, route, Number(value))
  if (isJinja(value) || field.kind === 'text' || field.kind === 'path' || field.kind === 'raw')
    return setValue(text, path, route, value)
  switch (field.kind) {
    case 'choice':
      return setValue(text, path, route, value)
    case 'bool':
      return setValue(text, path, route, value === 'true' || value === 'yes')
    case 'int':
    case 'float':
      return setValue(text, path, route, Number(value))
    case 'list':
      return setStructured(
        text,
        path,
        route,
        raw
          .split('\n')
          .filter((line) => line.trim() !== '')
          .map((line) => entryOf(line, field.elements)),
      )
    case 'dict':
      return setStructured(text, path, route, parse(value) as Record<string, unknown>)
  }
}

/** The block at a path of the text, for the forms. */
export function blockAt(text: string, path: Block['path']): Block | undefined {
  const find = (blocks: Block[]): Block | undefined => {
    for (const block of blocks) {
      if (block.path.length === path.length && block.path.every((part, i) => part === path[i]))
        return block
      for (const section of block.sections) {
        const found = find(section.blocks)
        if (found) return found
      }
    }
    return undefined
  }
  return find(parseBlocks(text).blocks)
}
