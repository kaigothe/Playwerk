import type { InventoryModel } from '../inventory'
import { namesInExpression } from './jinja'
import { levelOf, titleOf, type PrecedenceId } from './precedence-table'
import type { ProjectModel, VarDefinition } from './types'

/*
 * Which definition of a variable wins for a host, by the rules of Ansible, and which it covers.
 * Nothing is evaluated: a value stays the text that stands in the file; what only a run can know
 * is marked as uncertain instead of guessed.
 *
 * Ansible is the reference. The tests compare this against `ansible-inventory --host`; a result
 * that differs there is a bug here unless the variable is marked uncertain.
 */

export interface PlayContext {
  /** Relative path of the playbook. */
  playbook: string
  /** The play's name, as the model has it. */
  play: string
  /** The roles of the play, in order (their defaults and vars count). */
  roles: string[]
}

/** One definition that applies to the host, with where it stands in the order. */
export interface Candidate {
  definition: VarDefinition
  level: number
  /** Position among the definitions of the same level for different groups (later wins). */
  rank: number
}

export interface ResolvedVariable {
  name: string
  winner: VarDefinition
  /** The definitions the winner covers, the strongest first. */
  overridden: VarDefinition[]
  /** Why the winner wins, in a sentence for each definition it covers. */
  reasons: string[]
  /**
   * The answer may not be what Ansible gives: a definition that a run decides (`set_fact`, …)
   * applies to the name, or a file encrypted as a whole may define it.
   */
  uncertain: boolean
  /** Names used in the winner's value, when it is an expression. */
  dependsOn: string[]
}

export interface HostResolution {
  host: string
  /** The groups the host is in, `all` first, in the order that decides between groups. */
  groups: string[]
  variables: ResolvedVariable[]
  /** Files encrypted as a whole that apply to the host: they may define variables the model cannot name. */
  encryptedFiles: string[]
}

/** Longest distance from `all`; a group in several places counts by its deepest. */
export function groupDepths(inventory: InventoryModel): Map<string, number> {
  const parents = new Map<string, string[]>()
  for (const group of Object.values(inventory.groups)) {
    for (const child of group.children)
      parents.set(child, [...(parents.get(child) ?? []), group.name])
  }
  const depths = new Map<string, number>()
  const depthOf = (name: string, seen: Set<string>): number => {
    if (name === 'all') return 0
    const known = depths.get(name)
    if (known !== undefined) return known
    if (seen.has(name)) return 1
    seen.add(name)
    const up = parents.get(name) ?? ['all']
    const depth = 1 + Math.max(...up.map((parent) => depthOf(parent, seen)))
    seen.delete(name)
    depths.set(name, depth)
    return depth
  }
  for (const name of Object.keys(inventory.groups)) depthOf(name, new Set())
  return depths
}

/**
 * The groups of a host, in the order Ansible merges them: by depth, then by `ansible_group_priority`
 * (default 1; higher is later), then by name. The group that comes last wins. `all` is first.
 */
export function orderedGroups(
  model: ProjectModel,
  inventory: InventoryModel,
  host: string,
): string[] {
  const direct = inventory.hosts[host]?.groups ?? []
  const parents = new Map<string, string[]>()
  for (const group of Object.values(inventory.groups)) {
    for (const child of group.children)
      parents.set(child, [...(parents.get(child) ?? []), group.name])
  }
  const all = new Set<string>(['all'])
  const queue = [...direct]
  while (queue.length > 0) {
    const group = queue.pop()!
    if (all.has(group)) continue
    all.add(group)
    queue.push(...(parents.get(group) ?? []))
  }
  const depths = groupDepths(inventory)
  const priority = (group: string): number => {
    const set = model.definitions.find(
      (definition) =>
        definition.name === 'ansible_group_priority' &&
        definition.scope.kind === 'group' &&
        definition.scope.name === group &&
        /^-?\d+$/.test(definition.value),
    )
    return set ? Number(set.value) : 1
  }
  return [...all].sort((a, b) => {
    if (a === 'all') return b === 'all' ? 0 : -1
    if (b === 'all') return 1
    return (
      (depths.get(a) ?? 1) - (depths.get(b) ?? 1) || priority(a) - priority(b) || a.localeCompare(b)
    )
  })
}

/** Levels whose definitions apply to a host through its groups or by its name, without any play. */
const HOST_LEVELS = new Set<PrecedenceId>([
  'inventory-file-group',
  'inventory-dir-group-all',
  'playbook-dir-group-all',
  'inventory-dir-group',
  'playbook-dir-group',
  'inventory-file-host',
  'inventory-dir-host',
  'playbook-dir-host',
])

/** Levels that need the play: its own variables and those of its roles. */
const PLAY_LEVELS = new Set<PrecedenceId>([
  'role-defaults',
  'play-vars',
  'play-vars-prompt',
  'play-vars-files',
  'role-vars',
  'role-params',
])

/** Levels of `group_vars` and `host_vars` next to the playbooks: they only apply when a playbook runs. */
const PLAYBOOK_LEVELS = new Set<PrecedenceId>([
  'playbook-dir-group-all',
  'playbook-dir-group',
  'playbook-dir-host',
])

export interface ResolveOptions {
  /**
   * Count the `group_vars` and `host_vars` next to the playbooks (default). `ansible-inventory`
   * has no playbook and does not read them: the tests that compare with it turn this off.
   */
  playbookLevels?: boolean
}

function applies(
  definition: VarDefinition,
  host: string,
  groups: string[],
  context: PlayContext | undefined,
  options: ResolveOptions,
): boolean {
  const scope = definition.scope
  if (options.playbookLevels === false && PLAYBOOK_LEVELS.has(definition.source)) return false
  if (HOST_LEVELS.has(definition.source)) {
    if (scope.kind === 'all') return true
    if (scope.kind === 'group') return groups.includes(scope.name)
    if (scope.kind === 'host') return scope.name === host
    return false
  }
  if (!context || !PLAY_LEVELS.has(definition.source)) return false
  if (scope.kind === 'role') return context.roles.includes(scope.name)
  if (scope.kind === 'play')
    return scope.playbook === context.playbook && scope.play === context.play
  return false
}

function explain(winner: Candidate, covered: Candidate): string {
  const w = winner.definition
  const c = covered.definition
  const where = (d: VarDefinition) => `${d.path}:${d.line}`
  if (winner.level !== covered.level) {
    return `${titleOf(w.source)} (level ${winner.level}, ${where(w)}) beats ${titleOf(c.source)} (level ${covered.level}, ${where(c)}).`
  }
  return `Both are at level ${winner.level} (${titleOf(w.source)}); the group ${describeScope(w)} comes later than ${describeScope(c)} (${where(w)} beats ${where(c)}).`
}

function describeScope(definition: VarDefinition): string {
  const scope = definition.scope
  return scope.kind === 'group' || scope.kind === 'host' || scope.kind === 'role'
    ? scope.name
    : 'all'
}

/**
 * For one host (and, when given, one play): every variable the files define for it, the
 * definition that wins, the ones it covers and why.
 */
export function resolveHost(
  model: ProjectModel,
  inventory: InventoryModel,
  host: string,
  context?: PlayContext,
  options: ResolveOptions = {},
): HostResolution {
  const groups = orderedGroups(model, inventory, host)
  const rankOf = new Map(groups.map((group, index) => [group, index]))

  const candidates = new Map<string, Candidate[]>()
  for (const definition of model.definitions) {
    if (!applies(definition, host, groups, context, options)) continue
    const rank =
      definition.scope.kind === 'group'
        ? (rankOf.get(definition.scope.name) ?? 0)
        : definition.scope.kind === 'all'
          ? 0
          : 0
    const list = candidates.get(definition.name) ?? []
    list.push({ definition, level: levelOf(definition.source), rank })
    candidates.set(definition.name, list)
  }

  // A name a run can set (`set_fact`, `register`, `include_vars`) may beat anything the files say.
  const dynamicNames = new Set(
    model.definitions.filter((d) => d.certainty === 'dynamic').map((d) => d.name),
  )

  const encryptedFiles = model.encryptedFiles.filter((path) =>
    fileAppliesToHost(path, host, groups),
  )

  const variables: ResolvedVariable[] = []
  for (const [name, list] of candidates) {
    // Strongest first: higher level, then the later group, then the later definition in the files.
    const sorted = [...list].sort(
      (a, b) => b.level - a.level || b.rank - a.rank || compareOrder(b.definition, a.definition),
    )
    const [winner, ...covered] = sorted
    variables.push({
      name,
      winner: winner!.definition,
      overridden: covered.map((entry) => entry.definition),
      reasons: covered.map((entry) => explain(winner!, entry)),
      // A file encrypted as a whole is noted once for the host (`encryptedFiles`), not on every variable.
      uncertain: dynamicNames.has(name) || winner!.definition.certainty === 'dynamic',
      dependsOn: winner!.definition.isExpression
        ? namesInExpression(stripJinjaDelimiters(winner!.definition.value))
        : [],
    })
  }
  variables.sort((a, b) => a.name.localeCompare(b.name))
  return { host, groups, variables, encryptedFiles }
}

/** Of two definitions at the same level and group, the later in the files wins (a duplicate key in one file). */
function compareOrder(a: VarDefinition, b: VarDefinition): number {
  return a.path === b.path ? a.line - b.line : a.path.localeCompare(b.path)
}

/** `{{ a }}-{{ b }}` → `a b`, so that the names can be found. */
function stripJinjaDelimiters(value: string): string {
  return [...value.matchAll(/\{\{-?([\s\S]*?)-?\}\}|\{%-?([\s\S]*?)-?%\}/g)]
    .map((m) => m[1] ?? m[2] ?? '')
    .join(' ')
}

/** Whether a file that is encrypted as a whole belongs to the host: a group_vars file of one of its groups, or its host_vars. */
/**
 * The files encrypted as a whole that apply to a host, weakest first: group files in the order of
 * their groups, then the host's own. A later file wins when two of them define the same name.
 */
export function encryptedFilesFor(
  model: ProjectModel,
  inventory: InventoryModel,
  host: string,
): string[] {
  const groups = orderedGroups(model, inventory, host)
  const rank = (path: string): number => {
    const group = /(?:^|\/)group_vars\/([^/]+?)(?:\.[^/.]+|\/.+)$/.exec(path)
    return group ? groups.indexOf(group[1]!) : groups.length
  }
  return model.encryptedFiles
    .filter((path) => fileAppliesToHost(path, host, groups))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

export function fileAppliesToHost(path: string, host: string, groups: string[]): boolean {
  const group = /(?:^|\/)group_vars\/([^/]+?)(?:\.[^/.]+|\/.+)$/.exec(path)
  if (group) return groups.includes(group[1]!)
  const hostVars = /(?:^|\/)host_vars\/([^/]+?)(?:\.[^/.]+|\/.+)$/.exec(path)
  if (hostVars) return hostVars[1] === host
  return false
}
