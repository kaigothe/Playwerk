import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import { HOST_NODE, variableNode, type ProvenanceGraph } from '@shared/project-model/graph'

export type NodeKind = 'source' | 'variable' | 'host'

export interface PlacedNode {
  id: string
  kind: NodeKind
  x: number
  y: number
  width: number
  height: number
}

export const SIZE: Record<NodeKind, { width: number; height: number }> = {
  source: { width: 300, height: 66 },
  variable: { width: 160, height: 30 },
  host: { width: 180, height: 52 },
}

const elk = new ELK()

/**
 * Where each node of the graph goes: places on the left, the variables between (when there are
 * any), the host on the right, in layers by ELK. The order of the places follows the order of
 * Ansible's levels. Only positions come out; the drawing is the view's job.
 */
export async function layoutGraph(graph: ProvenanceGraph): Promise<PlacedNode[]> {
  const kinds = new Map<string, NodeKind>()
  const children: ElkNode[] = []
  const add = (id: string, kind: NodeKind) => {
    kinds.set(id, kind)
    children.push({ id, ...SIZE[kind] })
  }
  for (const source of graph.sources) add(source.id, 'source')
  for (const name of graph.variables) add(variableNode(name), 'variable')
  add(HOST_NODE, 'host')

  const root = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.spacing.nodeNode': '14',
      'elk.layered.spacing.nodeNodeBetweenLayers': '90',
      // Keep the order the nodes are given in (weakest place first) instead of shuffling to untangle.
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children,
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })),
  })
  return (root.children ?? []).map((node) => ({
    id: node.id,
    kind: kinds.get(node.id)!,
    x: node.x ?? 0,
    y: node.y ?? 0,
    width: node.width ?? SIZE[kinds.get(node.id)!].width,
    height: node.height ?? SIZE[kinds.get(node.id)!].height,
  }))
}
