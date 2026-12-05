import { describe, expect, it } from 'vitest'
import type { InventoryModel } from '../inventory'
import { appliesTo } from './applies'
import { buildProjectModel } from './index'

const files = (record: Record<string, string>) =>
  Object.entries(record).map(([path, text]) => ({ path, text }))
const model = buildProjectModel(
  files({
    'inventory/group_vars/all.yml': 'port: 80\nonly_all: 1\n',
    'inventory/group_vars/web.yml': 'port: 8080\n',
    'inventory/host_vars/h2.yml': 'port: 9090\n',
    'roles/r/defaults/main.yml': 'role_var: 1\n',
  }),
  { inventorySources: ['inventory/hosts.yml'] },
)
const inventory: InventoryModel = {
  groups: {
    all: { name: 'all', children: ['web', 'db'], hosts: [], vars: {} },
    web: { name: 'web', children: [], hosts: ['h1', 'h2'], vars: {} },
    db: { name: 'db', children: [], hosts: ['d1'], vars: {} },
  },
  hosts: {
    h1: { name: 'h1', groups: ['web'], vars: {} },
    h2: { name: 'h2', groups: ['web'], vars: {} },
    d1: { name: 'd1', groups: ['db'], vars: {} },
  },
  roots: ['all'],
}

describe('which hosts a variable of a vars file applies to', () => {
  it('splits them into where this definition wins and where another covers it', () => {
    expect(appliesTo(model, inventory, 'inventory/group_vars/all.yml', 'port')).toEqual({
      effective: ['d1'],
      covered: ['h1', 'h2'],
      truncated: false,
    })
    expect(appliesTo(model, inventory, 'inventory/group_vars/web.yml', 'port')).toEqual({
      effective: ['h1'],
      covered: ['h2'],
      truncated: false,
    })
    expect(appliesTo(model, inventory, 'inventory/host_vars/h2.yml', 'port')).toEqual({
      effective: ['h2'],
      covered: [],
      truncated: false,
    })
    expect(
      appliesTo(model, inventory, 'inventory/group_vars/all.yml', 'only_all')?.effective,
    ).toEqual(['d1', 'h1', 'h2'])
  })

  it('has no answer for a role file or a name the file does not define', () => {
    expect(appliesTo(model, inventory, 'roles/r/defaults/main.yml', 'role_var')).toBeUndefined()
    expect(appliesTo(model, inventory, 'inventory/group_vars/web.yml', 'nope')).toBeUndefined()
  })
})
