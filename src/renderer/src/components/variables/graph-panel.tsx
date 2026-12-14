import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { GraphSource, ProvenanceGraph } from '@shared/project-model/graph'
import type { HostResolution } from '@shared/project-model/precedence'
import { cn } from '@renderer/lib/utils'
import { layoutGraph, SIZE, type PlacedNode } from './graph-layout'
import { HostPanel } from './host-panel'

interface SourceData extends Record<string, unknown> {
  source: GraphSource
}
interface VariableData extends Record<string, unknown> {
  name: string
}
interface HostData extends Record<string, unknown> {
  host: string
}

const ends = (
  <>
    <Handle type="target" position={Position.Left} className="!opacity-0" isConnectable={false} />
    <Handle type="source" position={Position.Right} className="!opacity-0" isConnectable={false} />
  </>
)

function SourceNode({ data }: NodeProps<Node<SourceData>>) {
  const { t } = useTranslation()
  const { source } = data
  return (
    <div
      className="flex h-full flex-col justify-center rounded-md border bg-card px-3 text-xs shadow-sm"
      data-testid="graph-source"
      data-path={source.path}
      title={t('variables.graph.openFile', { path: source.path })}
    >
      <span className="truncate font-mono">{source.path}</span>
      <span className="truncate text-muted-foreground">{source.level}</span>
      <span className="truncate text-muted-foreground">
        {t('variables.graph.gives', { count: source.wins })}
        {source.covered > 0 && ` · ${t('variables.graph.covers', { count: source.covered })}`}
      </span>
      {ends}
    </div>
  )
}

function VariableNode({ data }: NodeProps<Node<VariableData>>) {
  return (
    <div
      className="flex h-full items-center justify-center rounded-full border bg-background px-3 font-mono text-xs"
      data-testid="graph-variable"
      data-name={data.name}
    >
      <span className="truncate">{data.name}</span>
      {ends}
    </div>
  )
}

function HostNode({ data }: NodeProps<Node<HostData>>) {
  const { t } = useTranslation()
  return (
    <div
      className="flex h-full cursor-pointer items-center justify-center rounded-md border-2 border-primary bg-card px-3 text-sm font-medium"
      data-testid="graph-host"
      title={t('variables.graph.panel.open')}
    >
      <span className="truncate">{data.host}</span>
      {ends}
    </div>
  )
}

// React Flow types a node type by its data; ours differ per kind, so the map is typed loosely.
/** The gap between the graph and the edge of the view, in pixels (a plain number means pixels in React Flow). */
const FIT_PADDING = 48

const nodeTypes = {
  source: SourceNode,
  variable: VariableNode,
  host: HostNode,
} as unknown as NodeTypes

function toFlow(
  graph: ProvenanceGraph,
  placed: PlacedNode[],
  sources: Map<string, GraphSource>,
): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = placed.map((node) => {
    const base = {
      id: node.id,
      type: node.kind,
      position: { x: node.x, y: node.y },
      width: SIZE[node.kind].width,
      height: SIZE[node.kind].height,
      draggable: false,
      selectable: false,
    }
    if (node.kind === 'source') return { ...base, data: { source: sources.get(node.id)! } }
    if (node.kind === 'variable') return { ...base, data: { name: node.id.slice('var:'.length) } }
    return { ...base, data: { host: graph.host } }
  })
  const edges: Edge[] = graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: 'default',
    ...(edge.kind === 'summary' && { label: String(edge.count) }),
    markerEnd: {
      type: MarkerType.ArrowClosed,
      width: 14,
      height: 14,
      color: edge.kind === 'covered' ? 'var(--muted-foreground)' : 'var(--primary)',
    },
    data: { kind: edge.kind },
    className: `playwerk-edge-${edge.kind}`,
    style:
      edge.kind === 'covered'
        ? { stroke: 'var(--muted-foreground)', strokeDasharray: '6 4', opacity: 0.6 }
        : edge.kind === 'value'
          ? { stroke: 'var(--primary)', opacity: 0.55 }
          : {
              stroke: 'var(--primary)',
              strokeWidth:
                edge.kind === 'summary' ? 1 + Math.min(3, Math.log2(edge.count + 1) / 2) : 2,
            },
  }))
  return { nodes, edges }
}

interface GraphPanelProps {
  resolution: HostResolution
  host: string
  graph: ProvenanceGraph
  /** A variable the graph is narrowed to, with a way back. */
  selected: string | undefined
  onClearSelection: () => void
  onOpenSource: (source: GraphSource) => void
  onOpenVariable: (name: string) => void
}

/**
 * Where the values of a host come from, as a picture: the places on the left, the host on the
 * right. With many variables one line per place (the number is how many values it gives); once the
 * variables are narrowed down by the filters or by choosing one, one line per variable.
 */
export function GraphPanel({
  resolution,
  host,
  graph,
  selected,
  onClearSelection,
  onOpenSource,
  onOpenVariable,
}: GraphPanelProps) {
  const { t } = useTranslation()
  // The side panel is open for the host that was clicked; another host starts with it closed.
  const [openFor, setOpenFor] = useState<string>()
  // The layout belongs to the graph it was made for; for another graph there is none yet.
  const [layout, setLayout] = useState<{
    graph: ProvenanceGraph
    nodes?: PlacedNode[]
    failed?: boolean
  }>()
  const placed = layout?.graph === graph ? layout.nodes : undefined
  const failed = layout?.graph === graph && layout.failed === true

  useEffect(() => {
    let current = true
    layoutGraph(graph).then(
      (nodes) => current && setLayout({ graph, nodes }),
      (error: unknown) => {
        console.error('Could not lay out the graph', error)
        if (current) setLayout({ graph, failed: true })
      },
    )
    return () => {
      current = false
    }
  }, [graph])

  const flow = useMemo(() => {
    if (!placed) return undefined
    return toFlow(graph, placed, new Map(graph.sources.map((source) => [source.id, source])))
  }, [graph, placed])

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="variables-graph" data-host={host}>
      <div className="flex flex-wrap items-center gap-3 border-b px-3 py-1.5 text-xs text-muted-foreground">
        <span data-testid="graph-mode" data-detailed={graph.detailed}>
          {graph.detailed ? t('variables.graph.modeDetail') : t('variables.graph.modeSummary')}
        </span>
        <span className="inline-flex items-center gap-1">
          <svg width="28" height="6" aria-hidden>
            <line x1="0" y1="3" x2="28" y2="3" stroke="currentColor" strokeWidth="2" />
          </svg>
          {t('variables.graph.legendWins')}
        </span>
        <span className="inline-flex items-center gap-1">
          <svg width="28" height="6" aria-hidden>
            <line
              x1="0"
              y1="3"
              x2="28"
              y2="3"
              stroke="currentColor"
              strokeWidth="2"
              strokeDasharray="6 4"
            />
          </svg>
          {t('variables.graph.legendCovered')}
        </span>
        {selected && (
          <button
            type="button"
            className={cn('rounded-md border px-2 py-0.5 hover:bg-accent')}
            onClick={onClearSelection}
            data-testid="graph-clear-selection"
          >
            {t('variables.graph.clearSelection', { name: selected })}
          </button>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1" data-testid="graph-canvas">
          {failed && (
            <p role="alert" className="p-4 text-sm text-destructive">
              {t('variables.graph.failed')}
            </p>
          )}
          {graph.sources.length === 0 && !failed && (
            <p className="p-4 text-sm text-muted-foreground">{t('variables.none')}</p>
          )}
          {flow && graph.sources.length > 0 && (
            <ReactFlow
              // A new view when the panel opens or closes, so the graph is fitted to the room that is left.
              key={`${host}-${graph.detailed}-${openFor === host}`}
              nodes={flow.nodes}
              edges={flow.edges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: FIT_PADDING }}
              minZoom={0.1}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              onNodeClick={(_event, node) => {
                if (node.type === 'source') onOpenSource((node.data as SourceData).source)
                else if (node.type === 'variable') onOpenVariable((node.data as VariableData).name)
                else if (node.type === 'host') setOpenFor(host)
              }}
              proOptions={{ hideAttribution: false }}
            >
              <Background />
              <Controls showInteractive={false} position="top-right" />
            </ReactFlow>
          )}
        </div>
        {openFor === host && (
          <HostPanel resolution={resolution} onClose={() => setOpenFor(undefined)} />
        )}
      </div>
    </div>
  )
}
