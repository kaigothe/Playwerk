import { describe, expect, it } from 'vitest'
import type { InventoryModel } from '../inventory'
import { buildProjectModel, type ModelOptions } from './index'
import { encryptedFilesFor, groupDepths, orderedGroups, resolveHost } from './precedence'
import { PRECEDENCE_TABLE } from './precedence-table'

const options: ModelOptions = { inventorySources: ['inventory/hosts.yml'] }
const files = (record: Record<string, string>) =>
  Object.entries(record).map(([path, text]) => ({ path, text }))

function inventory(
  groups: Record<string, { children?: string[]; hosts?: string[] }>,
): InventoryModel {
  const model: InventoryModel = { groups: {}, hosts: {}, roots: [] }
  for (const [name, group] of Object.entries(groups)) {
    model.groups[name] = {
      name,
      children: group.children ?? [],
      hosts: group.hosts ?? [],
      vars: {},
    }
    for (const host of group.hosts ?? []) {
      model.hosts[host] ??= { name: host, groups: [], vars: {} }
      if (name !== 'all') model.hosts[host]!.groups.push(name)
    }
  }
  return model
}

const winnerOf = (
  record: Record<string, string>,
  inv: InventoryModel,
  host: string,
  name: string,
  context?: Parameters<typeof resolveHost>[3],
) => {
  const result = resolveHost(buildProjectModel(files(record), options), inv, host, context)
  return result.variables.find((variable) => variable.name === name)
}

const plain = inventory({
  all: { children: ['web', 'app'] },
  web: { hosts: ['h1', 'h2'] },
  app: { hosts: ['h1'] },
})

describe('the table', () => {
  it('has Ansible’s 22 levels, in order, once each', () => {
    expect(PRECEDENCE_TABLE.map((entry) => entry.level)).toEqual(
      Array.from({ length: 22 }, (_, i) => i + 1),
    )
    expect(new Set(PRECEDENCE_TABLE.map((entry) => entry.id)).size).toBe(22)
  })
})

describe('the levels that apply to a host', () => {
  // One variable defined at every level from 3 to 10; removing the winner reveals the next.
  const all: Record<string, string> = {
    'inventory/hosts.yml':
      'all:\n  vars:\n    v: 3 inventory file group\n  children:\n    web:\n      hosts:\n        h1:\n          v: 8 inventory file host\n',
    'inventory/group_vars/all.yml': 'v: 4 inventory group_vars/all\n',
    'group_vars/all.yml': 'v: 5 playbook group_vars/all\n',
    'inventory/group_vars/web.yml': 'v: 6 inventory group_vars/web\n',
    'group_vars/web.yml': 'v: 7 playbook group_vars/web\n',
    'inventory/host_vars/h1.yml': 'v: 9 inventory host_vars\n',
    'host_vars/h1.yml': 'v: 10 playbook host_vars\n',
  }
  const inv = inventory({ all: { children: ['web'] }, web: { hosts: ['h1'] } })

  it('lets a higher level win, step by step', () => {
    const order = [
      'host_vars/h1.yml',
      'inventory/host_vars/h1.yml',
      'inventory/hosts.yml',
      'group_vars/web.yml',
      'inventory/group_vars/web.yml',
      'group_vars/all.yml',
      'inventory/group_vars/all.yml',
    ]
    const remaining = { ...all }
    const winners: string[] = []
    for (const path of order) {
      winners.push(winnerOf(remaining, inv, 'h1', 'v')!.winner.value)
      delete remaining[path]
    }
    expect(winners).toEqual([
      '10 playbook host_vars',
      '9 inventory host_vars',
      '8 inventory file host',
      '7 playbook group_vars/web',
      '6 inventory group_vars/web',
      '5 playbook group_vars/all',
      '4 inventory group_vars/all',
    ])
    // With only the inventory file's group var left, that one gives the value.
    delete remaining['inventory/group_vars/all.yml']
    expect(
      winnerOf(
        { ...remaining, 'inventory/hosts.yml': 'all:\n  vars:\n    v: 3 inventory file group\n' },
        inv,
        'h1',
        'v',
      )!.winner.value,
    ).toBe('3 inventory file group')
  })

  it('names what the winner covers, strongest first, with the reason', () => {
    const result = winnerOf(all, inv, 'h1', 'v')!
    expect(result.winner.path).toBe('host_vars/h1.yml')
    expect(result.overridden.map((d) => d.path)).toEqual([
      'inventory/host_vars/h1.yml',
      'inventory/hosts.yml',
      'group_vars/web.yml',
      'inventory/group_vars/web.yml',
      'group_vars/all.yml',
      'inventory/group_vars/all.yml',
      'inventory/hosts.yml',
    ])
    expect(result.reasons[0]).toBe(
      'Playbook host_vars/* (level 10, host_vars/h1.yml:1) beats Inventory host_vars/* (level 9, inventory/host_vars/h1.yml:1).',
    )
  })

  it('does not count the playbook levels when told not to (as ansible-inventory does)', () => {
    const result = resolveHost(buildProjectModel(files(all), options), inv, 'h1', undefined, {
      playbookLevels: false,
    })
    expect(result.variables.find((v) => v.name === 'v')!.winner.value).toBe('9 inventory host_vars')
  })

  it('applies only what belongs to the host: its groups and its name', () => {
    const r = {
      'inventory/group_vars/web.yml': 'only_web: 1\n',
      'inventory/group_vars/other.yml': 'only_other: 1\n',
      'inventory/host_vars/h1.yml': 'only_h1: 1\n',
      'inventory/host_vars/h2.yml': 'only_h2: 1\n',
    }
    const names = resolveHost(buildProjectModel(files(r), options), plain, 'h1').variables.map(
      (v) => v.name,
    )
    expect(names).toEqual(['only_h1', 'only_web'])
  })
})

describe('the order of groups', () => {
  it('puts all first, then deeper groups later, then by priority, then by name', () => {
    const inv = inventory({
      all: { children: ['parent', 'b_group', 'a_group', 'low', 'high'] },
      parent: { children: ['child'] },
      child: { hosts: ['h'] },
      b_group: { hosts: ['h'] },
      a_group: { hosts: ['h'] },
      low: { hosts: ['h'] },
      high: { hosts: ['h'] },
    })
    const model = buildProjectModel(
      files({
        'inventory/hosts.yml':
          'all:\n  children:\n    low:\n      vars:\n        ansible_group_priority: 5\n    high:\n      vars:\n        ansible_group_priority: 20\n',
      }),
      options,
    )
    expect(groupDepths(inv).get('child')).toBe(2)
    // a_group and b_group and parent (depth 1, priority 1): by name; low (5) and high (20): later; child (depth 2): last.
    expect(orderedGroups(model, inv, 'h')).toEqual([
      'all',
      'a_group',
      'b_group',
      'parent',
      'low',
      'high',
      'child',
    ])
  })

  it('lets the later group win between groups of the same depth', () => {
    const r = {
      'inventory/group_vars/app.yml': 'v: app\n',
      'inventory/group_vars/web.yml': 'v: web\n',
    }
    expect(winnerOf(r, plain, 'h1', 'v')!.winner.value).toBe('web') // `web` comes after `app`
    expect(winnerOf(r, plain, 'h1', 'v')!.reasons[0]).toMatch(/group web comes later than app/)
  })

  it('counts a group that is the child of several by its deepest place', () => {
    const inv = inventory({
      all: { children: ['a', 'x'] },
      a: { children: ['x'] },
      x: { hosts: ['h'] },
    })
    expect(groupDepths(inv).get('x')).toBe(2)
  })
})

describe('the context of a play', () => {
  const r = {
    'roles/web/defaults/main.yml': 'v: role default\nonly_default: 1\n',
    'roles/web/vars/main.yml': 'w: role vars\n',
    'inventory/group_vars/all.yml': 'v: group_vars all\nw: group_vars all\n',
    'site.yml':
      '- name: Web\n  hosts: all\n  vars:\n    p: play var\n  roles:\n    - role: web\n      q: role param\n  tasks: []\n',
  }
  const context = { playbook: 'site.yml', play: 'Web', roles: ['web'] }

  it('puts role defaults below group_vars, and role vars and play vars above them', () => {
    expect(winnerOf(r, plain, 'h1', 'v', context)!.winner.value).toBe('group_vars all')
    expect(winnerOf(r, plain, 'h1', 'w', context)!.winner.value).toBe('role vars')
    expect(winnerOf(r, plain, 'h1', 'p', context)!.winner.source).toBe('play-vars')
    expect(winnerOf(r, plain, 'h1', 'q', context)!.winner.source).toBe('role-params')
  })

  it('does not apply play or role definitions without the play', () => {
    expect(winnerOf(r, plain, 'h1', 'p')).toBeUndefined()
    expect(winnerOf(r, plain, 'h1', 'only_default')).toBeUndefined()
    // A role the play does not use does not count either.
    expect(winnerOf(r, plain, 'h1', 'only_default', { ...context, roles: [] })).toBeUndefined()
  })

  it('does not apply the vars of another play', () => {
    expect(winnerOf(r, plain, 'h1', 'p', { ...context, play: 'Other' })).toBeUndefined()
  })
})

describe('what is not certain', () => {
  it('marks a name a run may set, and notes an encrypted file once for the host', () => {
    const dynamic = {
      'inventory/group_vars/all.yml': 'v: 1\nplain: 2\n',
      'site.yml': '- hosts: all\n  tasks:\n    - ansible.builtin.set_fact:\n        v: 3\n',
    }
    const result = resolveHost(buildProjectModel(files(dynamic), options), plain, 'h1')
    expect(result.variables.find((v) => v.name === 'v')!.uncertain).toBe(true)
    expect(result.variables.find((v) => v.name === 'plain')!.uncertain).toBe(false)

    const encrypted = {
      'inventory/group_vars/web/vault.yml': '$ANSIBLE_VAULT;1.1;AES256\n6162\n',
      'inventory/group_vars/all.yml': 'plain: 2\n',
    }
    const enc = resolveHost(buildProjectModel(files(encrypted), options), plain, 'h1')
    expect(enc.encryptedFiles).toEqual(['inventory/group_vars/web/vault.yml'])
    // The encrypted file is noted once for the host, not on every variable.
    expect(enc.variables[0]!.uncertain).toBe(false)
    // A host the encrypted file does not belong to has no such note.
    const other = inventory({ all: { children: ['db'] }, db: { hosts: ['d1'] } })
    expect(
      resolveHost(buildProjectModel(files(encrypted), options), other, 'd1').encryptedFiles,
    ).toEqual([])
  })

  it('keeps an expression as it is, and notes which variables it needs', () => {
    const r = {
      'inventory/group_vars/all.yml': 'url: "http://{{ host_name }}:{{ port | default(80) }}/"\n',
    }
    const result = winnerOf(r, plain, 'h1', 'url')!
    expect(result.winner.isExpression).toBe(true)
    expect(result.dependsOn).toEqual(['host_name', 'port'])
  })

  it('lets the later of two definitions in one level and group win (a later file, or a later line)', () => {
    const r = {
      'inventory/group_vars/web/a.yml': 'v: from a\n',
      'inventory/group_vars/web/b.yml': 'v: from b\n',
    }
    expect(winnerOf(r, plain, 'h1', 'v')!.winner.value).toBe('from b')
  })
})

describe('encrypted files of a host', () => {
  it('lists the ones that apply, weakest first: groups in their order, the host last', () => {
    const encrypted = {
      'inventory/host_vars/h1/vault.yml': '$ANSIBLE_VAULT;1.1;AES256\n6162\n',
      'inventory/group_vars/web/vault.yml': '$ANSIBLE_VAULT;1.1;AES256\n6162\n',
      'inventory/group_vars/all/vault.yml': '$ANSIBLE_VAULT;1.1;AES256\n6162\n',
      'inventory/host_vars/h2/vault.yml': '$ANSIBLE_VAULT;1.1;AES256\n6162\n',
    }
    const model = buildProjectModel(files(encrypted), options)
    expect(encryptedFilesFor(model, plain, 'h1')).toEqual([
      'inventory/group_vars/all/vault.yml',
      'inventory/group_vars/web/vault.yml',
      'inventory/host_vars/h1/vault.yml',
    ])
  })
})
