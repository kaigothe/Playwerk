import { describe, expect, it } from 'vitest'
import { insertBlock } from '../../src/shared/blocks/operations'

const file = `---
- name: Server
  hosts: all

  tasks:
    - name: Eins
      ansible.builtin.stat:
        path: /tmp

    - name: Zwei
      ansible.builtin.debug:
        msg: hi
`
const target = { parent: [0], section: 'tasks', index: 2 } as never

const add = (snippet: string, text = file): string => {
  const result = insertBlock(text, target, snippet)
  if (!result.ok) throw new Error(result.reason)
  return result.text
}

describe('insertBlock keeps the indentation of the file', () => {
  it('takes a snippet that nests by four columns to two', () => {
    const text = add('- name: Neu\n  ansible.builtin.copy:\n      dest: /x\n      mode: "0644"')
    expect(text).toContain(
      '\n    - name: Neu\n      ansible.builtin.copy:\n        dest: /x\n        mode: "0644"\n',
    )
  })

  it('takes a snippet with the key behind "-   " to the column of the file', () => {
    const text = add('-   name: Neu\n    ansible.builtin.debug:\n      msg: x')
    expect(text).toContain('\n    - name: Neu\n      ansible.builtin.debug:\n        msg: x\n')
  })

  it('widens a snippet when the file nests by four', () => {
    const wide = `---
- name: Server
  hosts: all

  tasks:
    - name: Eins
      ansible.builtin.stat:
          path: /tmp
`
    const text = add('- name: Neu\n  ansible.builtin.copy:\n    dest: /x', wide)
    expect(text).toContain('\n    - name: Neu\n      ansible.builtin.copy:\n          dest: /x\n')
  })

  it('leaves a snippet that already fits alone', () => {
    const text = add('- name: Neu\n  ansible.builtin.debug:\n    msg: x')
    expect(text).toContain('\n    - name: Neu\n      ansible.builtin.debug:\n        msg: x\n')
  })
})
