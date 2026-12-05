import { describe, expect, it } from 'vitest'
import type { InventoryModel } from '@shared/inventory'
import { buildProjectModel } from '@shared/project-model'
import { buildProvenanceGraph, DETAIL_LIMIT } from '@shared/project-model/graph'
import { resolveHost } from '@shared/project-model/precedence'
import { layoutGraph } from './graph-layout'

const inventory: InventoryModel = {
  groups: {
    all: { name: 'all', children: ['web'], hosts: [], vars: {} },
    web: { name: 'web', children: [], hosts: ['h1'], vars: {} },
  },
  hosts: { h1: { name: 'h1', groups: ['web'], vars: {} } },
  roots: ['all'],
}

/** A host with `count` variables spread over six places, the way a grown project looks. */
function resolution(count: number) {
  const lines = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, i) => `v${from + i}: ${from + i}`).join('\n')
  const model = buildProjectModel(
    [
      { path: 'inventory/group_vars/all.yml', text: `${lines(0, count)}\n` },
      { path: 'inventory/group_vars/web.yml', text: `${lines(0, Math.floor(count / 2))}\n` },
      { path: 'inventory/host_vars/h1.yml', text: `${lines(0, Math.floor(count / 5))}\n` },
      { path: 'roles/a/defaults/main.yml', text: `${lines(0, Math.floor(count / 3))}\n` },
      { path: 'roles/b/vars/main.yml', text: `${lines(0, Math.floor(count / 4))}\n` },
      { path: 'site.yml', text: '- hosts: all\n  vars:\n    v0: 1\n  roles: [a, b]\n' },
    ],
    { inventorySources: ['inventory/hosts.yml'] },
  )
  return resolveHost(model, inventory, 'h1', {
    playbook: 'site.yml',
    play: 'site',
    roles: ['a', 'b'],
  })
}

describe('the layout of the graph', () => {
  it('puts places left of the variables and the variables left of the host, without overlap', async () => {
    const res = resolution(20)
    const graph = buildProvenanceGraph(res, res.variables.slice(0, 10))
    const nodes = await layoutGraph(graph)
    const x = (id: string) => nodes.find((n) => n.id === id)!.x
    expect(nodes).toHaveLength(graph.sources.length + graph.variables.length + 1)
    for (const source of graph.sources) expect(x(source.id)).toBeLessThan(x('var:v0'))
    expect(x('var:v0')).toBeLessThan(x('host'))
    for (const a of nodes) {
      for (const b of nodes) {
        if (a.id >= b.id) continue
        const apart =
          a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y
        expect(apart, `${a.id} overlaps ${b.id}`).toBe(true)
      }
    }
  })

  it('stays fast with 300 variables, as one edge per place and also with one per variable', async () => {
    const res = resolution(300)
    expect(res.variables).toHaveLength(300)

    let start = performance.now()
    const summary = buildProvenanceGraph(res)
    const summaryNodes = await layoutGraph(summary)
    const summaryMs = performance.now() - start
    expect(summary.detailed).toBe(false)
    expect(summaryNodes.length).toBeLessThanOrEqual(10)

    // The most the view ever draws in detail, and then the worst case: all 300 as nodes.
    start = performance.now()
    await layoutGraph(buildProvenanceGraph(res, res.variables.slice(0, DETAIL_LIMIT)))
    const detailMs = performance.now() - start

    const everything = buildProvenanceGraph(res, res.variables)
    everything.variables = res.variables.map((v) => v.name)
    everything.edges = res.variables.flatMap((v) => [
      {
        id: `a>${v.name}`,
        source: everything.sources[0]!.id,
        target: `var:${v.name}`,
        kind: 'wins' as const,
        count: 1,
      },
      {
        id: `${v.name}>h`,
        source: `var:${v.name}`,
        target: 'host',
        kind: 'value' as const,
        count: 1,
      },
    ])
    start = performance.now()
    const worst = await layoutGraph(everything)
    const worstMs = performance.now() - start
    expect(worst).toHaveLength(everything.sources.length + 300 + 1)

    console.log(
      `layout: summary ${summaryMs.toFixed(0)} ms, ${DETAIL_LIMIT} variables ${detailMs.toFixed(0)} ms, 300 as nodes ${worstMs.toFixed(0)} ms`,
    )
    expect(summaryMs).toBeLessThan(1000)
    expect(detailMs).toBeLessThan(1000)
    expect(worstMs).toBeLessThan(5000)
  }, 30_000)
})
