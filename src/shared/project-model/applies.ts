import type { InventoryModel } from '../inventory'
import { fileAppliesToHost, orderedGroups, resolveHost } from './precedence'
import type { ProjectModel } from './types'

/** The most hosts looked at: each one is resolved on its own. */
export const APPLIES_LIMIT = 200

export interface AppliesTo {
  /** Hosts for which this definition is the one Ansible uses. */
  effective: string[]
  /** Hosts the file applies to, where a stronger definition of the name wins. */
  covered: string[]
  /** More hosts than `APPLIES_LIMIT`: the lists are cut. */
  truncated: boolean
}

/**
 * For a variable defined in a `group_vars` or `host_vars` file: the hosts it applies to, split
 * into those where this very definition wins and those where another one covers it. Undefined when
 * the file is no such file (roles and plays belong to a run, not to hosts) or does not define the name.
 */
export function appliesTo(
  model: ProjectModel,
  inventory: InventoryModel,
  path: string,
  name: string,
): AppliesTo | undefined {
  if (!/(?:^|\/)(?:group|host)_vars\//.test(path)) return undefined
  const definition = model.definitions.find((d) => d.path === path && d.name === name)
  const kind = definition?.scope.kind
  if (!definition || (kind !== 'all' && kind !== 'group' && kind !== 'host')) return undefined
  const hosts = Object.keys(inventory.hosts)
    .filter((host) => fileAppliesToHost(path, host, orderedGroups(model, inventory, host)))
    .sort()
  const effective: string[] = []
  const covered: string[] = []
  for (const host of hosts.slice(0, APPLIES_LIMIT)) {
    const winner = resolveHost(model, inventory, host).variables.find(
      (v) => v.name === name,
    )?.winner
    if (winner && winner.path === path && winner.line === definition.line) effective.push(host)
    else covered.push(host)
  }
  return { effective, covered, truncated: hosts.length > APPLIES_LIMIT }
}
