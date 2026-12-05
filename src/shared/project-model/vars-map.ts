import type { Node, YAMLMap } from 'yaml'
import type { PrecedenceId } from './precedence-table'
import type { Certainty, VarDefinition, VarScope } from './types'
import { hasJinja, keyName, lineOf, shownValue, type Parsed } from './yaml-util'

export interface DefinitionContext {
  path: string
  source: PrecedenceId
  scope: VarScope
  /** Applied to every definition: `dynamic` for sources whose names are known but whose use is at run time. */
  certainty?: Certainty
  reason?: string
}

/**
 * The variables a map defines: its top-level keys. A nested map is one variable (`app`), not one
 * per inner key. An encrypted value (`!vault`) is a variable whose value is not known; a name made
 * with Jinja is a variable that only a run can name.
 */
export function definitionsOfMap(
  parsed: Parsed,
  map: YAMLMap,
  context: DefinitionContext,
): VarDefinition[] {
  const definitions: VarDefinition[] = []
  for (const pair of map.items) {
    const name = keyName(pair)
    if (name === undefined || name === '') continue
    const value = pair.value as Node | null
    const encrypted = value?.tag === '!vault'
    const text = encrypted ? '' : shownValue(parsed, value)
    const dynamicName = hasJinja(name)

    let certainty: Certainty = context.certainty ?? 'static'
    let reason = context.reason
    if (encrypted) certainty = 'encrypted'
    if (dynamicName) {
      certainty = 'dynamic'
      reason = 'the name is made with Jinja'
    }
    definitions.push({
      name,
      value: text,
      isExpression: !encrypted && hasJinja(text),
      path: context.path,
      line: lineOf(parsed, pair.key as Node),
      source: context.source,
      scope: context.scope,
      certainty,
      ...(reason !== undefined && certainty === 'dynamic' && { reason }),
    })
  }
  return definitions
}
