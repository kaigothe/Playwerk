import { describe, expect, it } from 'vitest'
import { symbolAt } from './symbol'

const text = `- name: Web
  hosts: web
  vars:
    port: 80
  tasks:
    - name: Check
      ansible.builtin.stat:
        path: /tmp
      register: port_check
      when: port_check.stat.exists
      notify:
        - Restart nginx
        - "web reload"
      tags: [web, proxy]
    - name: Show
      ansible.builtin.debug:
        msg: "{{ port }} done"
  handlers:
    - name: Restart nginx
      listen: web reload
`

/** The symbol at the first `|` of the marked line: lines are numbered from 1, columns from 1. */
const at = (line: number, needle: string, offset = 0, path = 'site.yml') => {
  const source = text.split('\n')[line - 1]!
  return symbolAt(text, line, source.indexOf(needle) + 1 + offset, path)
}

describe('symbolAt', () => {
  it('takes a key of vars as a variable', () => {
    expect(at(4, 'port')).toEqual({ kind: 'variable', name: 'port' })
  })

  it('takes names in Jinja and in bare expressions as variables', () => {
    expect(at(17, 'port')).toEqual({ kind: 'variable', name: 'port' })
    expect(at(10, 'port_check', 2)).toEqual({ kind: 'variable', name: 'port_check' })
    expect(at(9, 'port_check', 2)).toEqual({ kind: 'variable', name: 'port_check' })
  })

  it('takes notify and listen entries, and handler names, as handlers (the whole name)', () => {
    expect(at(12, 'Restart', 3)).toEqual({ kind: 'handler', name: 'Restart nginx' })
    expect(at(13, 'web reload', 3)).toEqual({ kind: 'handler', name: 'web reload' })
    expect(at(20, 'web reload', 3)).toEqual({ kind: 'handler', name: 'web reload' })
    expect(at(19, 'Restart', 3)).toEqual({ kind: 'handler', name: 'Restart nginx' })
  })

  it('takes the tag under the cursor in a flow list', () => {
    expect(at(14, 'proxy', 2)).toEqual({ kind: 'tag', name: 'proxy' })
    expect(at(14, 'web', 1)).toEqual({ kind: 'tag', name: 'web' })
  })

  it('has nothing for a task name, a module or a comment', () => {
    expect(at(6, 'Check', 1)).toBeUndefined()
    expect(at(7, 'ansible', 3)).toBeUndefined()
    expect(at(2, 'hosts', 1)).toBeUndefined()
    expect(symbolAt('# {{ port }}\n', 1, 6, 'a.yml')).toBeUndefined()
  })
})
