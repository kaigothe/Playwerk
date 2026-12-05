import { describe, expect, it } from 'vitest'
import type { InventoryModel } from '../inventory'
import { buildProvenanceGraph, DETAIL_LIMIT } from './graph'
import { buildProjectModel } from './index'
import { resolveHost } from './precedence'

const files = (record: Record<string, string>) =>
  Object.entries(record).map(([path, text]) => ({ path, text }))
const inventory: InventoryModel = {
  groups: {
    all: { name: 'all', children: ['web'], hosts: [], vars: {} },
    web: { name: 'web', children: [], hosts: ['h1'], vars: {} },
  },
  hosts: { h1: { name: 'h1', groups: ['web'], vars: {} } },
  roots: ['all'],
}
const resolution = (record: Record<string, string>) =>
  resolveHost(
    buildProjectModel(files(record), { inventorySources: ['inventory/hosts.yml'] }),
    inventory,
    'h1',
  )

describe('the graph of where a host gets its values', () => {
  const small = resolution({
    'inventory/group_vars/all.yml': 'port: 80\nname: a\n',
    'inventory/group_vars/web.yml': 'port: 8080\n',
    'inventory/host_vars/h1.yml': 'name: b\n',
  })

  it('has one place per file and level, the weakest first, and counts what each wins and covers', () => {
    const graph = buildProvenanceGraph(small)
    expect(graph.sources.map((s) => [s.path, s.wins, s.covered])).toEqual([
      ['inventory/group_vars/all.yml', 0, 2],
      ['inventory/group_vars/web.yml', 1, 0],
      ['inventory/host_vars/h1.yml', 1, 0],
    ])
    expect(graph.host).toBe('h1')
  })

  it('draws one edge per variable when there are few: solid from the winner, dashed from what it covers', () => {
    const graph = buildProvenanceGraph(small)
    expect(graph.detailed).toBe(true)
    const edges = graph.edges.map((e) => `${e.kind}:${e.variable}:${e.source.split('|')[0]}`)
    expect(graph.variables).toEqual(['name', 'port'])
    // Each variable then leads on to the host.
    expect(graph.edges.filter((e) => e.kind === 'value').map((e) => [e.source, e.target])).toEqual([
      ['var:name', 'host'],
      ['var:port', 'host'],
    ])
    expect(edges).toContain('wins:port:inventory/group_vars/web.yml')
    expect(edges).toContain('covered:port:inventory/group_vars/all.yml')
    expect(edges).toContain('wins:name:inventory/host_vars/h1.yml')
    expect(edges).toContain('covered:name:inventory/group_vars/all.yml')
  })

  it('draws one edge per place when there are many variables, however many there are', () => {
    const many = Array.from({ length: 300 }, (_, i) => `v${i}: ${i}`).join('\n')
    const resolved = resolution({
      'inventory/group_vars/all.yml': `${many}\n`,
      'inventory/group_vars/web.yml': `${many.split('\n').slice(0, 120).join('\n')}\n`,
    })
    expect(resolved.variables.length).toBe(300)
    const graph = buildProvenanceGraph(resolved)
    expect(graph.detailed).toBe(false)
    expect(graph.edges).toHaveLength(2)
    expect(graph.edges.map((e) => e.count).sort((a, b) => a - b)).toEqual([120, 180])
  })

  it('switches to one edge per variable once the variables are narrowed down to the limit', () => {
    const many = Array.from({ length: 300 }, (_, i) => `v${i}: ${i}`).join('\n')
    const resolved = resolution({ 'inventory/group_vars/all.yml': `${many}\n` })
    expect(buildProvenanceGraph(resolved, resolved.variables.slice(0, DETAIL_LIMIT)).detailed).toBe(
      true,
    )
    expect(
      buildProvenanceGraph(resolved, resolved.variables.slice(0, DETAIL_LIMIT + 1)).detailed,
    ).toBe(false)
    expect(buildProvenanceGraph(resolved, []).edges).toEqual([])
  })
})
