import { describe, expect, it } from 'vitest'
import { parseBlocks, type Block } from './model'
import { deleteBlock, expandRole, insertBlock, moveBlock, wrapInBlock } from './operations'
import { removeRoleKey, roleDetails, setRoleTags, setRoleValue } from './role'

const PLAY = `# a play
- name: Web
  hosts: webserver
  become: true
  roles:
    - nginx
    - { role: certbot, nginx_tls: true }
    - role: users
      users_admin: root   # keep
      when: ansible_os_family == "Debian"
  tasks:
    - name: Ping
      ansible.builtin.ping:
`

const rolesOf = (text: string): Block[] =>
  parseBlocks(text).blocks[0]!.sections.find((section) => section.key === 'roles')?.blocks ?? []

describe('roles in the block model', () => {
  it('reads short, flow and block roles as role blocks, and the tasks next to them', () => {
    const play = parseBlocks(PLAY).blocks[0]!
    expect(play.sections.map((section) => section.key)).toEqual(['roles', 'tasks'])
    const roles = rolesOf(PLAY)
    expect(roles.map((role) => [role.type, role.name, role.compact === true])).toEqual([
      ['role', 'nginx', true],
      ['role', 'certbot', true],
      ['role', 'users', false],
    ])
    expect(roles[0]!.itemLine).toBe(6)
    expect(play.sections[1]!.blocks[0]!.type).toBe('task')
  })

  it('keeps roles with an anchor or without a name raw', () => {
    const text = '- hosts: all\n  roles:\n    - &x nginx\n    - { tags: a }\n    - 5\n'
    const roles = rolesOf(text)
    expect(roles.map((role) => role.type)).toEqual(['raw', 'raw', 'raw'])
  })

  it('a play without roles has no section for them', () => {
    const play = parseBlocks('- hosts: all\n  tasks:\n    - ansible.builtin.ping:\n').blocks[0]!
    expect(play.sections.map((section) => section.key)).toEqual(['tasks'])
  })
})

describe('operations on roles', () => {
  it('adds a role to an existing list, and makes the list when there is none', () => {
    const added = insertBlock(PLAY, { parent: [0], section: 'roles', index: 99 }, '- role: docker')
    expect(added.ok && rolesOf(added.text).map((role) => role.name)).toEqual([
      'nginx',
      'certbot',
      'users',
      'docker',
    ])
    const bare = '- hosts: all\n  tasks:\n    - name: x\n      ansible.builtin.ping:\n'
    const made = insertBlock(bare, { parent: [0], section: 'roles', index: 0 }, '- role: nginx')
    expect(made.ok && rolesOf(made.text).map((role) => role.name)).toEqual(['nginx'])
    expect(made.ok && made.text).toContain('  roles:\n    - role: nginx')
  })

  it('refuses a task in the list of roles and a role among the tasks', () => {
    expect(
      insertBlock(
        PLAY,
        { parent: [0], section: 'roles', index: 0 },
        '- name: x\n  ansible.builtin.ping:',
      ).ok,
    ).toBe(false)
    expect(
      insertBlock(PLAY, { parent: [0], section: 'tasks', index: 0 }, '- role: docker').ok,
    ).toBe(false)
    const task = parseBlocks(PLAY).blocks[0]!.sections[1]!.blocks[0]!
    expect(moveBlock(PLAY, task.path, { parent: [0], section: 'roles', index: 0 }).ok).toBe(false)
    const role = rolesOf(PLAY)[0]!
    expect(moveBlock(PLAY, role.path, { parent: [0], section: 'tasks', index: 0 }).ok).toBe(false)
    expect(wrapInBlock(PLAY, [role.path], 'x').ok).toBe(false)
  })

  it('moves and deletes roles; nothing else in the text changes', () => {
    const roles = rolesOf(PLAY)
    const moved = moveBlock(PLAY, roles[0]!.path, { parent: [0], section: 'roles', index: 3 })
    expect(moved.ok && rolesOf(moved.text).map((role) => role.name)).toEqual([
      'certbot',
      'users',
      'nginx',
    ])
    const removed = deleteBlock(PLAY, roles[1]!.path)
    expect(removed.ok && rolesOf(removed.text).map((role) => role.name)).toEqual(['nginx', 'users'])
    expect(removed.ok && removed.text).toContain('# a play')
    expect(removed.ok && removed.text).toContain('      ansible.builtin.ping:')
  })

  it('writes a short role out as a mapping, a role that is one already stays as it is', () => {
    const [short, flow, full] = rolesOf(PLAY)
    const one = expandRole(PLAY, short!.path)
    expect(one.ok && one.text).toContain('    - role: nginx\n    - { role: certbot')
    const two = expandRole(PLAY, flow!.path)
    expect(two.ok && two.text).toContain('    - role: certbot\n      nginx_tls: true\n')
    expect(rolesOf((two as { text: string }).text).map((role) => role.name)).toEqual([
      'nginx',
      'certbot',
      'users',
    ])
    const same = expandRole(PLAY, full!.path)
    expect(same.ok && same.text).toBe(PLAY)
  })
})

describe('what the form shows and writes', () => {
  it('shows when, tags and the variables of a role', () => {
    const [short, flow, full] = rolesOf(PLAY)
    expect(roleDetails(PLAY, short!)).toEqual({ name: 'nginx', when: '', tags: [], variables: [] })
    expect(roleDetails(PLAY, flow!)?.variables).toEqual([
      { route: ['nginx_tls'], name: 'nginx_tls', value: 'true' },
    ])
    const details = roleDetails(PLAY, full!)
    expect(details?.when).toBe('ansible_os_family == "Debian"')
    expect(details?.variables).toEqual([
      { route: ['users_admin'], name: 'users_admin', value: 'root' },
    ])
  })

  it('sets a variable and a when on a short role, typed as YAML reads them', () => {
    const short = rolesOf(PLAY)[0]!
    const a = setRoleValue(PLAY, short.path, ['nginx_port'], '8443')
    expect(a.ok && a.text).toContain('    - role: nginx\n      nginx_port: 8443\n')
    const b = setRoleValue((a as { text: string }).text, short.path, ['when'], 'nginx_tls')
    expect(b.ok && rolesOf(b.text)[0]!.name).toBe('nginx')
    expect(b.ok && b.text).toContain('      when: nginx_tls\n')
  })

  it('changes a variable of a block role in place, keeping its comment', () => {
    const full = rolesOf(PLAY)[2]!
    const changed = setRoleValue(PLAY, full.path, ['users_admin'], 'ops')
    expect(changed.ok && changed.text).toContain('      users_admin: ops   # keep')
  })

  it('sets and removes tags and keys; an empty value removes the key', () => {
    const full = rolesOf(PLAY)[2]!
    const tagged = setRoleTags(PLAY, full.path, ['web', 'users'])
    expect(tagged.ok && tagged.text).toContain('tags: ["web","users"]')
    const cleared = setRoleValue(PLAY, full.path, ['when'], '')
    expect(cleared.ok && cleared.text).not.toContain('ansible_os_family')
    expect(removeRoleKey(PLAY, full.path, ['not_there']).ok).toBe(true)
  })

  it('reads variables under vars: and writes them there', () => {
    const text = '- hosts: all\n  roles:\n    - role: web\n      vars:\n        port: 80\n'
    const role = rolesOf(text)[0]!
    expect(roleDetails(text, role)?.variables).toEqual([
      { route: ['vars', 'port'], name: 'port', value: '80' },
    ])
    const changed = setRoleValue(text, role.path, ['vars', 'port'], '8080')
    expect(changed.ok && changed.text).toContain('        port: 8080')
  })
})
