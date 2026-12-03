import { describe, expect, it } from 'vitest'
import { parseInventoryList } from './model'

const list = JSON.stringify({
  _meta: {
    hostvars: {
      'web-1': {
        ansible_host: '10.0.0.1',
        secret: { __ansible_vault: '$ANSIBLE_VAULT;1.1;AES256\n61' },
      },
      'db-1': { ansible_port: 2222 },
      orphan: { x: 1 },
    },
  },
  all: { children: ['ungrouped', 'prod', 'webservers'] },
  prod: { hosts: ['web-1', 'db-1'], children: ['webservers'] },
  webservers: { hosts: ['web-1'], vars: { tier: 'web' } },
  ungrouped: { hosts: [] },
})

describe('parseInventoryList', () => {
  const model = parseInventoryList(list)!

  it('reads groups with hosts, children and the group vars', () => {
    expect(model.groups['prod']).toEqual({
      name: 'prod',
      children: ['webservers'],
      hosts: ['web-1', 'db-1'],
      vars: {},
    })
    expect(model.groups['webservers']!.vars).toEqual({ tier: 'web' })
  })

  it('reads hosts with their groups (without all) and the variables Ansible reports', () => {
    expect(model.hosts['web-1']).toMatchObject({
      groups: ['prod', 'webservers'],
      vars: { ansible_host: '10.0.0.1' },
    })
    expect(model.hosts['db-1']!.vars).toEqual({ ansible_port: 2222 })
  })

  it('keeps a host that is in no group, and lists the groups that are nobody’s child as roots', () => {
    expect(model.hosts['orphan']).toMatchObject({ groups: [], vars: { x: 1 } })
    expect(model.roots).toEqual(['prod', 'ungrouped'])
  })

  it('never passes on the text of an encrypted value', () => {
    expect(model.hosts['web-1']!.vars['secret']).toEqual({ __playwerk: 'vault' })
    expect(JSON.stringify(model)).not.toContain('ANSIBLE_VAULT')
  })

  it('skips warnings before the JSON', () => {
    expect(parseInventoryList(`[WARNING]: x\n${list}`)).toBeDefined()
  })

  it.each(['', 'nothing', '[1]', '{broken', '"text"'])('is undefined for %j', (text) => {
    expect(parseInventoryList(text)).toBeUndefined()
  })

  it('handles an inventory without any host', () => {
    expect(
      parseInventoryList('{"_meta":{"hostvars":{}},"all":{"children":["ungrouped"]}}'),
    ).toEqual({
      groups: { all: { name: 'all', children: ['ungrouped'], hosts: [], vars: {} } },
      hosts: {},
      roots: [],
    })
  })
})
