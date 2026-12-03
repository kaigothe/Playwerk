import type { InventoryModel } from './inventory'
import type { ProjectEnvironment } from './project'

/*
 * Which environment (dev, staging, prod) a host belongs to: the one whose groups contain the host,
 * directly or through a group above it. A host in the groups of two environments is a conflict,
 * and is shown as one rather than silently put into one of them.
 */

export interface HostEnvironment {
  /** The environment the host belongs to; undefined when none (or when there is a conflict). */
  environment: ProjectEnvironment | undefined
  /** More than one environment claims the host. */
  conflicts: ProjectEnvironment[]
}

/** Every group a host is in, with the groups above them. */
export function groupsOfHostDeep(model: InventoryModel, host: string): Set<string> {
  const parents = new Map<string, string[]>()
  for (const group of Object.values(model.groups)) {
    for (const child of group.children)
      parents.set(child, [...(parents.get(child) ?? []), group.name])
  }
  const found = new Set<string>()
  const queue = [...(model.hosts[host]?.groups ?? [])]
  while (queue.length > 0) {
    const group = queue.pop()!
    if (found.has(group)) continue
    found.add(group)
    queue.push(...(parents.get(group) ?? []))
  }
  return found
}

export function environmentOfHost(
  model: InventoryModel,
  host: string,
  environments: ProjectEnvironment[],
): HostEnvironment {
  const groups = groupsOfHostDeep(model, host)
  const matching = environments.filter((environment) =>
    environment.groups.some((group) => groups.has(group)),
  )
  if (matching.length === 1) return { environment: matching[0], conflicts: [] }
  return { environment: undefined, conflicts: matching.length > 1 ? matching : [] }
}

export function resolveEnvironments(
  model: InventoryModel,
  environments: ProjectEnvironment[],
): Record<string, HostEnvironment> {
  return Object.fromEntries(
    Object.keys(model.hosts).map((host) => [host, environmentOfHost(model, host, environments)]),
  )
}

/** The hosts a group (with all below it), a host or `all` stands for. */
export function hostsOfPattern(model: InventoryModel, pattern: string | undefined): string[] {
  if (!pattern || pattern === 'all') return Object.keys(model.hosts)
  const hosts = new Set<string>()
  for (const part of pattern.split(',')) {
    if (model.hosts[part]) {
      hosts.add(part)
      continue
    }
    const seen = new Set<string>()
    const walk = (name: string) => {
      const group = model.groups[name]
      if (!group || seen.has(name)) return
      seen.add(name)
      group.hosts.forEach((host) => hosts.add(host))
      group.children.forEach(walk)
    }
    walk(part)
  }
  return [...hosts]
}

/** Colour classes of the palette, as complete class names so that the style sheet contains them. */
export const environmentStyle = {
  red: { dot: 'bg-red-500', text: 'text-red-600 dark:text-red-400', frame: 'border-red-500' },
  orange: {
    dot: 'bg-orange-500',
    text: 'text-orange-600 dark:text-orange-400',
    frame: 'border-orange-500',
  },
  yellow: {
    dot: 'bg-yellow-500',
    text: 'text-yellow-600 dark:text-yellow-400',
    frame: 'border-yellow-500',
  },
  green: {
    dot: 'bg-green-500',
    text: 'text-green-600 dark:text-green-400',
    frame: 'border-green-500',
  },
  blue: { dot: 'bg-blue-500', text: 'text-blue-600 dark:text-blue-400', frame: 'border-blue-500' },
  purple: {
    dot: 'bg-purple-500',
    text: 'text-purple-600 dark:text-purple-400',
    frame: 'border-purple-500',
  },
  gray: { dot: 'bg-gray-400', text: 'text-gray-600 dark:text-gray-400', frame: 'border-gray-400' },
} as const
