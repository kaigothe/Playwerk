import { describe, expect, it } from 'vitest'
import { findTaskModules } from './tasks'

const names = (text: string) =>
  findTaskModules(text).map((t) => [t.module, t.params.map((p) => p.name)])

describe('findTaskModules', () => {
  it('finds the module of each task of a play and the names of its parameters', () => {
    expect(
      names(`
- name: Play
  hosts: all
  tasks:
    - name: Copy
      ansible.builtin.copy:
        src: a
        dest: b
        mode: "0644"
      when: x
    - name: Install
      apt:
        name: nginx
`),
    ).toEqual([
      ['ansible.builtin.copy', ['src', 'dest', 'mode']],
      ['apt', ['name']],
    ])
  })

  it('looks in pre_tasks, post_tasks and handlers, and in blocks of any depth', () => {
    expect(
      names(`
- hosts: all
  pre_tasks:
    - ansible.builtin.ping: {}
  tasks:
    - block:
        - name: inner
          ansible.builtin.file:
            path: /x
        - block:
            - ansible.builtin.debug:
                msg: deep
      rescue:
        - ansible.builtin.debug:
            msg: failed
      always:
        - ansible.builtin.command:
            cmd: ls
  post_tasks:
    - ansible.builtin.stat:
        path: /y
  handlers:
    - name: restart
      ansible.builtin.service:
        name: x
`).map(([module]) => module),
    ).toEqual([
      'ansible.builtin.ping',
      'ansible.builtin.file',
      'ansible.builtin.debug',
      'ansible.builtin.debug',
      'ansible.builtin.command',
      'ansible.builtin.stat',
      'ansible.builtin.service',
    ])
  })

  it('reads a tasks file, where the items themselves are tasks', () => {
    expect(
      names(`
- name: A
  ansible.builtin.file:
    path: /a
- name: B
  ansible.builtin.copy:
    src: x
`),
    ).toEqual([
      ['ansible.builtin.file', ['path']],
      ['ansible.builtin.copy', ['src']],
    ])
  })

  it('does not mistake task keywords for the module', () => {
    expect(
      names(`
- hosts: all
  tasks:
    - name: n
      become: true
      register: r
      tags: [a]
      with_items: [1]
      ansible.builtin.debug:
        msg: x
      ignore_errors: true
`),
    ).toEqual([['ansible.builtin.debug', ['msg']]])
  })

  it('gives no parameters for a free-form or argument-less module', () => {
    expect(
      names(`
- hosts: all
  tasks:
    - ansible.builtin.command: ls -l
    - ansible.builtin.ping:
`),
    ).toEqual([
      ['ansible.builtin.command', []],
      ['ansible.builtin.ping', []],
    ])
  })

  it('does not take a templated or odd key for a module', () => {
    expect(
      names(`
- hosts: all
  tasks:
    - "{{ module }}":
        a: 1
`),
    ).toEqual([])
  })

  it('skips play-level keys and roles', () => {
    expect(
      names(`
- hosts: all
  roles:
    - common
  vars:
    a: 1
`),
    ).toEqual([])
  })

  it('gives the places of the module and of each parameter, 1-based', () => {
    const [task] = findTaskModules(
      '- hosts: all\n  tasks:\n    - ansible.builtin.copy:\n        src: a\n        bogus: 1\n',
    )
    expect(task!.moduleRange).toEqual({ line: 3, column: 7, endLine: 3, endColumn: 27 })
    expect(task!.params[0]!.range).toEqual({ line: 4, column: 9, endLine: 4, endColumn: 12 })
    expect(task!.params[1]!).toMatchObject({
      name: 'bogus',
      range: { line: 5, column: 9, endLine: 5, endColumn: 14 },
    })
  })

  it('counts columns in characters, not bytes, so umlauts and other scripts do not shift them', () => {
    const [task] = findTaskModules(
      '- hosts: all\n  tasks:\n    - ansible.builtin.debug:\n        msg: "Größe – 日本語"\n        bogus: 1\n',
    )
    expect(task!.params[1]!.range).toMatchObject({ line: 5, column: 9 })
  })

  it.each([
    ['broken YAML', '- hosts: all\n  tasks:\n    - ansible.builtin.copy:\n  src: [unclosed\n'],
    ['a mapping, not a list', 'hosts: all\ntasks: []\n'],
    ['nothing', ''],
    ['a scalar', 'just text'],
  ])('finds nothing in %s, and does not throw', (_name, text) => {
    expect(findTaskModules(text)).toEqual([])
  })
})
