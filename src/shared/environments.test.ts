import { describe, expect, it } from 'vitest'
import type { InventoryModel } from './inventory'
import type { ProjectEnvironment } from './project'
import { environmentOfHost, hostsOfPattern, resolveEnvironments } from './environments'

const model: InventoryModel = {
  groups: {
    all: { name: 'all', children: ['dev', 'prod', 'webservers'], hosts: [], vars: {} },
    dev: { name: 'dev', children: [], hosts: ['dev-web', 'dev-db'], vars: {} },
    prod: { name: 'prod', children: ['prod-eu'], hosts: ['prod-web'], vars: {} },
    'prod-eu': { name: 'prod-eu', children: [], hosts: ['eu-db'], vars: {} },
    webservers: { name: 'webservers', children: [], hosts: ['dev-web', 'prod-web'], vars: {} },
  },
  hosts: {
    'dev-web': { name: 'dev-web', groups: ['dev', 'webservers'], vars: {} },
    'dev-db': { name: 'dev-db', groups: ['dev'], vars: {} },
    'prod-web': { name: 'prod-web', groups: ['prod', 'webservers'], vars: {} },
    'eu-db': { name: 'eu-db', groups: ['prod-eu'], vars: {} },
    loose: { name: 'loose', groups: [], vars: {} },
  },
  roots: ['dev', 'prod', 'webservers'],
}

const dev: ProjectEnvironment = { name: 'dev', groups: ['dev'], color: 'green', protection: 'none' }
const prod: ProjectEnvironment = {
  name: 'prod',
  groups: ['prod'],
  color: 'red',
  protection: 'high',
}

describe('environmentOfHost', () => {
  it('finds the environment of a host through its own groups and through the groups above them', () => {
    expect(environmentOfHost(model, 'dev-db', [dev, prod]).environment).toBe(dev)
    expect(environmentOfHost(model, 'prod-web', [dev, prod]).environment).toBe(prod)
    // eu-db is only in prod-eu, which is below prod.
    expect(environmentOfHost(model, 'eu-db', [dev, prod]).environment).toBe(prod)
  })

  it('has none for a host that no environment claims, and for an unknown host', () => {
    expect(environmentOfHost(model, 'loose', [dev, prod])).toEqual({
      environment: undefined,
      conflicts: [],
    })
    expect(environmentOfHost(model, 'nobody', [dev, prod])).toEqual({
      environment: undefined,
      conflicts: [],
    })
  })

  it('shows a host in two environments as a conflict, and puts it in neither', () => {
    const web: ProjectEnvironment = {
      name: 'web',
      groups: ['webservers'],
      color: 'blue',
      protection: 'none',
    }
    const result = environmentOfHost(model, 'prod-web', [dev, prod, web])
    expect(result.environment).toBeUndefined()
    expect(result.conflicts.map((e) => e.name)).toEqual(['prod', 'web'])
    // A host in only one of them is fine.
    expect(environmentOfHost(model, 'dev-db', [dev, prod, web]).environment).toBe(dev)
  })

  it('does not loop on groups that contain each other', () => {
    const loop: InventoryModel = {
      ...model,
      groups: {
        ...model.groups,
        a: { name: 'a', children: ['b'], hosts: ['h'], vars: {} },
        b: { name: 'b', children: ['a'], hosts: [], vars: {} },
      },
      hosts: { ...model.hosts, h: { name: 'h', groups: ['a'], vars: {} } },
    }
    expect(environmentOfHost(loop, 'h', [{ ...dev, groups: ['b'] }]).environment?.name).toBe('dev')
  })
})

describe('resolveEnvironments', () => {
  it('gives every host its answer', () => {
    const result = resolveEnvironments(model, [dev, prod])
    expect(Object.keys(result).sort()).toEqual(['dev-db', 'dev-web', 'eu-db', 'loose', 'prod-web'])
    expect(result['prod-web']!.environment).toBe(prod)
  })
})

describe('hostsOfPattern', () => {
  it('knows all, a host, a group with the groups below it, and a list', () => {
    expect(hostsOfPattern(model, undefined).sort()).toEqual([
      'dev-db',
      'dev-web',
      'eu-db',
      'loose',
      'prod-web',
    ])
    expect(hostsOfPattern(model, 'all')).toHaveLength(5)
    expect(hostsOfPattern(model, 'dev-db')).toEqual(['dev-db'])
    expect(hostsOfPattern(model, 'prod').sort()).toEqual(['eu-db', 'prod-web'])
    expect(hostsOfPattern(model, 'dev-db,prod-web').sort()).toEqual(['dev-db', 'prod-web'])
    expect(hostsOfPattern(model, 'nothing')).toEqual([])
  })
})
