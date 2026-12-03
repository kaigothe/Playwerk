import {
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  type Node,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml'
import type { TextRange } from '@shared/lsp'

/*
 * Finds the tasks of a playbook (or of a tasks file of a role) and, in each, the module and the
 * names of its parameters, with their places in the text. That is what the parameter check and
 * the hover without a language server need.
 */

export interface ParamRef {
  name: string
  range: TextRange
  /** The value, when it is a plain string; and where it is. */
  value?: { text: string; range: TextRange }
}

export interface TaskModule {
  /** The module as written: `ansible.builtin.copy` or `copy`. */
  module: string
  moduleRange: TextRange
  /** Empty when the module is given free-form (`command: ls -l`) or without arguments. */
  params: ParamRef[]
  /** The argument when the module is given as a string: `ansible.builtin.include_tasks: more.yml`. */
  argument?: { text: string; range: TextRange }
}

/** A role that a play names in its `roles:` list. */
export interface RoleRef {
  name: string
  range: TextRange
}

/** Keys of a task that are not the module. `with_*` is added separately. */
const TASK_KEYWORDS = new Set([
  'action',
  'any_errors_fatal',
  'args',
  'async',
  'become',
  'become_exe',
  'become_flags',
  'become_method',
  'become_user',
  'changed_when',
  'check_mode',
  'collections',
  'connection',
  'debugger',
  'delay',
  'delegate_facts',
  'delegate_to',
  'diff',
  'environment',
  'failed_when',
  'ignore_errors',
  'ignore_unreachable',
  'listen',
  'local_action',
  'loop',
  'loop_control',
  'module_defaults',
  'name',
  'no_log',
  'notify',
  'poll',
  'port',
  'register',
  'remote_user',
  'retries',
  'run_once',
  'tags',
  'throttle',
  'timeout',
  'until',
  'vars',
  'when',
  'block',
  'rescue',
  'always',
])

/** Keys of a play that hold tasks. */
const PLAY_TASK_LISTS = ['pre_tasks', 'tasks', 'post_tasks', 'handlers']

/** A key that is plainly a name, not a template or something odd. */
const PLAIN_KEY = /^[A-Za-z_][\w.-]*$/

interface Parsed {
  items: unknown[]
  range: (node: Node) => TextRange
}

/** The top-level list of a playbook or tasks file, with a way to get the place of a node. */
function parse(text: string): Parsed | undefined {
  const lineCounter = new LineCounter()
  const document = parseDocument(text, { lineCounter, prettyErrors: false })
  // A file that does not parse is the language server's to report; guessing at it only misleads.
  if (document.errors.length > 0 || !isSeq(document.contents)) return undefined
  return {
    items: document.contents.items,
    range: (node) => {
      const [start, end] = node.range ?? [0, 0, 0]
      const from = lineCounter.linePos(start)
      const to = lineCounter.linePos(end)
      return { line: from.line, column: from.col, endLine: to.line, endColumn: to.col }
    },
  }
}

/** The roles that the plays of a playbook name, by name and place. */
export function findRoleRefs(text: string): RoleRef[] {
  const parsed = parse(text)
  if (!parsed) return []
  const found: RoleRef[] = []
  for (const item of parsed.items) {
    if (!isMap(item)) continue
    const roles = item.get('roles', true)
    if (!isSeq(roles)) continue
    for (const role of roles.items) {
      // `- common` or `- role: common` or `- { name: common, vars: ... }`
      const node = isMap(role) ? (role.get('role', true) ?? role.get('name', true)) : role
      if (isScalar(node) && typeof node.value === 'string') {
        found.push({ name: node.value, range: parsed.range(node as Node) })
      }
    }
  }
  return found
}

export function findTaskModules(text: string): TaskModule[] {
  const parsed = parse(text)
  if (!parsed) return []
  const { range } = parsed
  const found: TaskModule[] = []

  const task = (node: unknown): void => {
    if (!isMap(node)) return
    // Blocks hold more tasks.
    for (const key of ['block', 'rescue', 'always']) {
      const inner = node.get(key, true)
      if (isSeq(inner)) tasks(inner)
    }

    for (const pair of node.items) {
      if (!isScalar(pair.key) || typeof pair.key.value !== 'string') continue
      const name = pair.key.value
      if (TASK_KEYWORDS.has(name) || name.startsWith('with_') || !PLAIN_KEY.test(name)) continue

      const params: ParamRef[] = []
      let argument: TaskModule['argument']
      if (isMap(pair.value)) {
        for (const parameter of pair.value.items) {
          if (isScalar(parameter.key) && typeof parameter.key.value === 'string') {
            const value = parameter.value
            params.push({
              name: parameter.key.value,
              range: range(parameter.key),
              ...(isScalar(value) &&
                typeof value.value === 'string' && {
                  value: { text: value.value, range: range(value as Node) },
                }),
            })
          }
        }
      } else if (isScalar(pair.value) && typeof pair.value.value === 'string') {
        argument = { text: pair.value.value, range: range(pair.value as Node) }
      }
      found.push({
        module: name,
        moduleRange: range(pair.key as Node),
        params,
        ...(argument && { argument }),
      })
      return // one module per task
    }
  }

  const tasks = (sequence: YAMLSeq): void => {
    for (const item of sequence.items) task(item)
  }

  const play = (node: YAMLMap): void => {
    for (const key of PLAY_TASK_LISTS) {
      const list = node.get(key, true)
      if (isSeq(list)) tasks(list)
    }
  }

  for (const item of parsed.items) {
    if (isMap(item) && (item.has('hosts') || item.has('import_playbook'))) play(item)
    // Otherwise a tasks file: the items themselves are tasks.
    else task(item)
  }
  return found
}
