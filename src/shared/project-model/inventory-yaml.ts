import { isMap } from 'yaml'
import type { VarDefinition } from './types'
import { definitionsOfMap } from './vars-map'
import { asMap, get, keyName, type Parsed } from './yaml-util'
import type { YAMLMap } from 'yaml'

/**
 * Variables written in a YAML inventory: `vars` of a group (also `all`), and the variables of a
 * host under `hosts`. Groups can be nested through `children`. An inventory of another kind (INI,
 * a script, a plugin) is not read here: Ansible's own answer is used for those.
 */
export function inventoryDefinitions(parsed: Parsed, path: string): VarDefinition[] {
  const root = asMap(parsed.doc.contents)
  if (!root) return []
  const definitions: VarDefinition[] = []
  const seen = new Set<YAMLMap>()

  const visitGroup = (name: string, map: YAMLMap, depth: number) => {
    if (depth > 30 || seen.has(map)) return
    seen.add(map)
    const vars = asMap(get(map, 'vars'))
    if (vars) {
      definitions.push(
        ...definitionsOfMap(parsed, vars, {
          path,
          source: 'inventory-file-group',
          scope: name === 'all' ? { kind: 'all' } : { kind: 'group', name },
        }),
      )
    }
    const hosts = asMap(get(map, 'hosts'))
    if (hosts) {
      for (const pair of hosts.items) {
        const host = keyName(pair)
        if (host === undefined || !isMap(pair.value)) continue
        definitions.push(
          ...definitionsOfMap(parsed, pair.value, {
            path,
            source: 'inventory-file-host',
            scope: { kind: 'host', name: host },
          }),
        )
      }
    }
    const children = asMap(get(map, 'children'))
    if (children) {
      for (const pair of children.items) {
        const child = keyName(pair)
        if (child !== undefined && isMap(pair.value)) visitGroup(child, pair.value, depth + 1)
      }
    }
  }

  for (const pair of root.items) {
    const name = keyName(pair)
    if (name !== undefined && isMap(pair.value)) visitGroup(name, pair.value, 0)
  }
  return definitions
}
