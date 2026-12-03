import { isMap, isScalar, isSeq, type Node, type YAMLMap } from 'yaml'
import { namesInExpression } from './jinja'
import type { PrecedenceId } from './precedence-table'
import type { VarDefinition, VarScope, VarUsage } from './types'
import { definitionsOfMap } from './vars-map'
import {
  asMap,
  excerptOf,
  get,
  hasJinja,
  itemsOf,
  keyName,
  lineOf,
  stringOf,
  type Parsed,
} from './yaml-util'

export interface PlaybookResult {
  definitions: VarDefinition[]
  usages: VarUsage[]
  /** `vars_files` entries: files whose variables are the play's (path as written, and the play). */
  varsFiles: Array<{ file: string; play: string }>
  /** `include_vars` entries: files loaded by a task at run time. */
  includeVars: Array<{ file: string; play: string }>
}

const TASK_LISTS = ['pre_tasks', 'tasks', 'post_tasks', 'handlers'] as const
const BLOCK_LISTS = ['block', 'rescue', 'always'] as const
const SET_FACT = new Set(['set_fact', 'ansible.builtin.set_fact', 'ansible.legacy.set_fact'])
const INCLUDE_VARS = new Set([
  'include_vars',
  'ansible.builtin.include_vars',
  'ansible.legacy.include_vars',
])
const INCLUDE_ROLE = /(^|\.)(include_role|import_role|include_tasks|import_tasks)$/
const CONDITIONS = ['when', 'changed_when', 'failed_when', 'until'] as const

/** Whether a YAML document looks like a playbook: a list of maps, of which at least one names its `hosts`. */
export function looksLikePlaybook(parsed: Parsed): boolean {
  const root = parsed.doc.contents
  return (
    isSeq(root) &&
    root.items.some((item) => isMap(item) && (item.has('hosts') || item.has('import_playbook')))
  )
}

/**
 * Variables of a playbook, from its plays: `vars`, `vars_prompt`, role parameters, and from the
 * tasks: `vars` of tasks and blocks, `set_fact`, `register`, `include_vars`. What a run decides
 * (`set_fact`, `register`, `include_vars`) is `dynamic`. Uses of variables in conditions are found
 * here as well; those in `{{ }}` anywhere in the file are found by the caller from the text.
 */
export function playbookResult(parsed: Parsed, path: string): PlaybookResult {
  const result: PlaybookResult = { definitions: [], usages: [], varsFiles: [], includeVars: [] }
  const root = parsed.doc.contents
  if (!isSeq(root)) return result

  const add = (
    map: YAMLMap | undefined,
    source: PrecedenceId,
    scope: VarScope,
    extra: { certainty?: 'dynamic'; reason?: string } = {},
  ) => {
    if (map)
      result.definitions.push(...definitionsOfMap(parsed, map, { path, source, scope, ...extra }))
  }
  const define = (
    name: string,
    node: Node | null | undefined,
    source: PrecedenceId,
    scope: VarScope,
    reason: string,
  ) => {
    result.definitions.push({
      name,
      value: excerptOf(parsed, node),
      isExpression: hasJinja(excerptOf(parsed, node)),
      path,
      line: lineOf(parsed, node),
      source,
      scope,
      certainty: 'dynamic',
      reason,
    })
  }

  const useNames = (node: Node | undefined, context: 'when' | 'loop') => {
    for (const item of itemsOf(node)) {
      const text = stringOf(item)
      if (text === undefined) continue
      for (const name of namesInExpression(text)) {
        result.usages.push({ name, path, line: lineOf(parsed, item), context })
      }
    }
  }

  const walkTasks = (list: Node | undefined, playName: string, depth: number) => {
    if (depth > 20) return
    for (const item of itemsOf(list)) {
      const task = asMap(item)
      if (!task) continue
      const line = lineOf(parsed, task)

      const isBlock = BLOCK_LISTS.some((key) => task.has(key))
      const vars = asMap(get(task, 'vars'))
      if (isBlock) {
        add(vars, 'block-vars', { kind: 'block', playbook: path, line })
        for (const key of BLOCK_LISTS) walkTasks(get(task, key), playName, depth + 1)
      } else {
        add(vars, 'task-vars', { kind: 'task', playbook: path, line })
      }

      const register = stringOf(get(task, 'register'))
      if (register)
        define(
          register,
          get(task, 'register'),
          'set-fact',
          { kind: 'task', playbook: path, line },
          'registered when the task runs',
        )

      for (const pair of task.items) {
        const key = keyName(pair)
        if (key === undefined) continue
        if (SET_FACT.has(key)) {
          const args = asMap(pair.value as Node)
          if (args) {
            for (const entry of args.items) {
              const name = keyName(entry)
              if (name && name !== 'cacheable')
                define(
                  name,
                  entry.value as Node,
                  'set-fact',
                  { kind: 'task', playbook: path, line },
                  'set by set_fact when the task runs',
                )
            }
          }
        } else if (INCLUDE_VARS.has(key)) {
          const node = pair.value as Node
          const file =
            stringOf(node) ??
            stringOf(get(asMap(node) ?? ({ get: () => undefined } as unknown as YAMLMap), 'file'))
          if (file && !hasJinja(file)) result.includeVars.push({ file, play: playName })
          else
            define(
              `(include_vars ${excerptOf(parsed, node, 40)})`,
              node,
              'include-vars',
              { kind: 'task', playbook: path, line },
              'the file is chosen when the task runs',
            )
        } else if (INCLUDE_ROLE.test(key)) {
          add(vars, 'include-params', { kind: 'task', playbook: path, line }, {})
        }
      }

      for (const condition of CONDITIONS) useNames(get(task, condition), 'when')
      for (const loopKey of ['loop', 'with_items', 'with_dict', 'with_list', 'with_nested']) {
        const loop = get(task, loopKey)
        if (loop && isScalar(loop)) useNames(loop, 'loop')
      }
    }
  }

  for (const item of root.items) {
    const play = asMap(item as Node)
    if (!play) continue
    const playName =
      stringOf(get(play, 'name')) ??
      stringOf(get(play, 'hosts')) ??
      `play at line ${lineOf(parsed, play)}`
    const scope: VarScope = { kind: 'play', playbook: path, play: playName }

    add(asMap(get(play, 'vars')), 'play-vars', scope)

    for (const entry of itemsOf(get(play, 'vars_files'))) {
      const file = stringOf(entry)
      if (file === undefined) continue
      if (hasJinja(file)) {
        define(
          `(vars_files ${file})`,
          entry,
          'play-vars-files',
          scope,
          'the file is chosen when the play runs',
        )
      } else {
        result.varsFiles.push({ file, play: playName })
      }
    }

    for (const entry of itemsOf(get(play, 'vars_prompt'))) {
      const prompt = asMap(entry)
      const name = prompt && stringOf(get(prompt, 'name'))
      if (name)
        define(name, get(prompt, 'name'), 'play-vars-prompt', scope, 'asked when the play starts')
    }

    for (const entry of itemsOf(get(play, 'roles'))) {
      const role = asMap(entry)
      if (!role) continue
      const roleName = stringOf(get(role, 'role')) ?? stringOf(get(role, 'name')) ?? ''
      // Everything but the role's own keywords is a parameter of the role.
      const keywords = new Set([
        'role',
        'name',
        'tags',
        'when',
        'vars',
        'become',
        'become_user',
        'delegate_to',
        'environment',
        'no_log',
        'loop',
        'with_items',
        'any_errors_fatal',
        'ignore_errors',
        'ignore_unreachable',
        'check_mode',
        'diff',
        'connection',
        'collections',
        'module_defaults',
        'port',
        'remote_user',
        'run_once',
        'throttle',
        'timeout',
        'debugger',
        'notify',
        'listen',
        'tags',
      ])
      const params = new Map<string, Node | null>()
      for (const pair of role.items) {
        const key = keyName(pair)
        if (key && !keywords.has(key)) params.set(key, pair.value as Node)
      }
      const roleVars = asMap(get(role, 'vars'))
      if (roleVars)
        for (const pair of roleVars.items) {
          const key = keyName(pair)
          if (key) params.set(key, pair.value as Node)
        }
      for (const [name, node] of params) {
        result.definitions.push({
          name,
          value: excerptOf(parsed, node),
          isExpression: hasJinja(excerptOf(parsed, node)),
          path,
          line: lineOf(parsed, node),
          source: 'role-params',
          scope: { kind: 'role', name: roleName },
          certainty: node?.tag === '!vault' ? 'encrypted' : 'static',
        })
      }
      useNames(get(role, 'when'), 'when')
    }

    for (const key of TASK_LISTS) walkTasks(get(play, key), playName, 0)
  }
  return result
}
