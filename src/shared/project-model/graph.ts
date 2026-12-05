import type { HostResolution, ResolvedVariable } from './precedence'
import { levelOf, titleOf } from './precedence-table'
import type { VarDefinition } from './types'

/*
 * "Where does a value come from" as a graph: the places that give values (a file at a level of
 * Ansible's order) on the left, the host on the right. With many variables the graph shows one
 * edge per place (how many values it wins); once the variables are narrowed down, one edge per
 * variable, solid from the definition that wins, dashed from each it covers.
 */

export const HOST_NODE = 'host'
/** More variables than this are drawn as one edge per place, not one per variable. */
export const DETAIL_LIMIT = 30

export interface GraphSource {
  /** `path|level`: the same file can hold group and host variables. */
  id: string
  path: string
  /** Ansible's name for the level (`inventory group_vars/*`). */
  level: string
  levelNumber: number
  /** The line of the first definition that wins, to jump to. */
  line: number
  /** How many values of the host this place gives. */
  wins: number
  /** How many definitions of this place a stronger one covers. */
  covered: number
}

/**
 *  - `summary`: a place to the host, with how many values it gives.
 *  - `wins` / `covered`: a place to a variable; solid when its definition wins, dashed when covered.
 *  - `value`: a variable to the host.
 */
export type GraphEdgeKind = 'summary' | 'wins' | 'covered' | 'value'

export interface GraphEdge {
  id: string
  source: string
  target: string
  kind: GraphEdgeKind
  /** The variable, for the edges of one variable. */
  variable?: string
  /** For a summary edge: how many values it carries. */
  count: number
}

/** The id of the node of a variable in the detailed graph. */
export const variableNode = (name: string) => `var:${name}`

export interface ProvenanceGraph {
  host: string
  sources: GraphSource[]
  /** The variables between places and host; empty unless `detailed`. */
  variables: string[]
  edges: GraphEdge[]
  /** The variables are nodes of their own (true), or each place has one edge to the host (false). */
  detailed: boolean
}

const sourceId = (definition: VarDefinition) => `${definition.path}|${definition.source}`

/**
 * The graph of a host. `variables` are the ones to show (all of them when nothing is filtered);
 * with at most `DETAIL_LIMIT` of them, and fewer than the host has, every variable gets its own edges.
 */
export function buildProvenanceGraph(
  resolution: HostResolution,
  variables: ResolvedVariable[] = resolution.variables,
): ProvenanceGraph {
  const detailed = variables.length > 0 && variables.length <= DETAIL_LIMIT
  const places = new Map<string, GraphSource>()
  const place = (definition: VarDefinition): GraphSource => {
    const id = sourceId(definition)
    let found = places.get(id)
    if (!found) {
      found = {
        id,
        path: definition.path,
        level: titleOf(definition.source),
        levelNumber: levelOf(definition.source),
        line: definition.line,
        wins: 0,
        covered: 0,
      }
      places.set(id, found)
    }
    return found
  }

  const edges: GraphEdge[] = []
  for (const variable of variables) {
    const winner = place(variable.winner)
    winner.wins++
    if (detailed) {
      edges.push({
        id: `${winner.id}>${variable.name}`,
        source: winner.id,
        target: variableNode(variable.name),
        kind: 'wins',
        variable: variable.name,
        count: 1,
      })
    }
    for (const covered of variable.overridden) {
      const other = place(covered)
      other.covered++
      if (detailed) {
        edges.push({
          id: `${other.id}>${variable.name}>${covered.line}`,
          source: other.id,
          target: variableNode(variable.name),
          kind: 'covered',
          variable: variable.name,
          count: 1,
        })
      }
    }
  }
  // Weakest place first: the order Ansible applies them in, the strongest last (next to the host).
  const sources = [...places.values()].sort(
    (a, b) => a.levelNumber - b.levelNumber || a.path.localeCompare(b.path),
  )
  if (detailed) {
    for (const variable of variables) {
      edges.push({
        id: `${variable.name}>host`,
        source: variableNode(variable.name),
        target: HOST_NODE,
        kind: 'value',
        variable: variable.name,
        count: 1,
      })
    }
  } else {
    for (const source of sources) {
      if (source.wins === 0) continue
      edges.push({
        id: `${source.id}>host`,
        source: source.id,
        target: HOST_NODE,
        kind: 'summary',
        count: source.wins,
      })
    }
  }
  return {
    host: resolution.host,
    sources,
    variables: detailed ? variables.map((variable) => variable.name) : [],
    edges,
    detailed,
  }
}
