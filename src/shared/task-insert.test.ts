import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { exampleTask, planTaskInsert, skeletonTask, type InsertPlan } from './task-insert'

/** Applies a plan to a text, as the editor does. */
function apply(text: string, plan: InsertPlan): string {
  const lines = text.split('\n')
  if (plan.atEnd) return text + plan.text
  const at = plan.line - 1
  return [
    ...lines.slice(0, at),
    ...plan.text.replace(/\n$/, '').split('\n'),
    ...lines.slice(at),
  ].join('\n')
}

const task = '- name: Copy a file\n  ansible.builtin.copy:\n    src: a\n    dest: /tmp/a'
const put = (text: string, line: number, snippet = task) =>
  apply(text, planTaskInsert(text, line, snippet))

describe('exampleTask', () => {
  const examples = `
# A comment about the first example
- name: Copy file with owner and permissions
  ansible.builtin.copy:
    src: /srv/myfiles/foo.conf
    dest: /etc/foo.conf
    mode: '0644'

- name: Second
  ansible.builtin.copy:
    src: b
    dest: c
`

  it('takes the first task of the examples with the comment above it, at indent 0', () => {
    expect(exampleTask(examples, 'ansible.builtin.copy', 'Copy', [])).toBe(
      "# A comment about the first example\n- name: Copy file with owner and permissions\n  ansible.builtin.copy:\n    src: /srv/myfiles/foo.conf\n    dest: /etc/foo.conf\n    mode: '0644'",
    )
  })

  it('moves an example that is indented, and does not take the next comment into it', () => {
    const indented =
      '    - name: Deep\n      ansible.builtin.ping:\n\n    # next\n    - name: Other\n      ansible.builtin.ping:\n'
    expect(exampleTask(indented, 'x.y.ping', 'Ping', [])).toBe(
      '- name: Deep\n  ansible.builtin.ping:',
    )
  })

  it('takes the first task of a play when the example is a whole play', () => {
    const play =
      '- hosts: all\n  tasks:\n    - name: In a play\n      ansible.builtin.ping:\n    - name: Two\n      ansible.builtin.ping:\n'
    expect(exampleTask(play, 'a.b.ping', 'Ping', [])).toBe(
      '- name: In a play\n  ansible.builtin.ping:',
    )
  })

  it('makes a task from the required parameters when there is no example', () => {
    const options = [
      { name: 'dest', required: true },
      { name: 'mode', required: false },
      { name: 'src', required: true, default: 'x' },
    ]
    expect(exampleTask('', 'ansible.builtin.copy', 'Copy files to remote locations', options)).toBe(
      '- name: Copy files to remote locations\n  ansible.builtin.copy:\n    dest:\n    src: x',
    )
    expect(exampleTask('just text, no task', 'a.b.c', 'Does c', [])).toBe(
      '- name: Does c\n  a.b.c:',
    )
  })

  it('makes valid YAML of every skeleton, also when the short description has odd characters', () => {
    for (const short of [
      'Use: a colon',
      '# starts like a comment',
      '"quoted" start',
      '[list] start',
      '',
    ]) {
      const text = skeletonTask('a.b.c', short, [{ name: 'p', required: true }])
      const parsed = parse(text) as Array<Record<string, unknown>>
      expect(parsed).toHaveLength(1)
      expect(parsed[0]).toHaveProperty('a.b.c')
    }
  })
})

describe('planTaskInsert', () => {
  const playbook = `---
- name: Play
  hosts: all
  tasks:
    - name: First
      ansible.builtin.ping:

    - name: Second
      ansible.builtin.debug:
        msg: hi

  handlers:
    - name: Restart
      ansible.builtin.service:
        name: x
        state: restarted
`

  it('on an empty line below a task, makes a sibling of that task', () => {
    // Line 11 is the empty line after the second task.
    const out = put(playbook, 11)
    expect(out).toContain(
      '        msg: hi\n\n    - name: Copy a file\n      ansible.builtin.copy:\n        src: a\n        dest: /tmp/a\n\n  handlers:',
    )
    expect(parse(out)).toBeTruthy()
  })

  it('on an empty line between two tasks, goes in between, with the empty lines kept', () => {
    // Line 7 is the empty line between First and Second.
    const out = put(playbook, 7)
    expect(out).toContain('      ansible.builtin.ping:\n\n    - name: Copy a file')
    expect(out).toContain('        dest: /tmp/a\n\n    - name: Second')
    expect(parse(out)).toBeTruthy()
  })

  it('on a line of a task, goes after that whole task with an empty line before', () => {
    // Line 9 is `ansible.builtin.debug:` of the second task.
    const out = put(playbook, 9)
    expect(out).toContain('        msg: hi\n\n    - name: Copy a file')
    const parsed = parse(out) as Array<{ tasks: Array<{ name: string }> }>
    expect(parsed[0]!.tasks.map((t) => t.name)).toEqual(['First', 'Second', 'Copy a file'])
  })

  it('on the tasks: line, becomes the first task, and keeps a blank line before the next one', () => {
    const out = put(playbook, 4)
    const parsed = parse(out) as Array<{ tasks: Array<{ name: string }> }>
    expect(parsed[0]!.tasks.map((t) => t.name)).toEqual(['Copy a file', 'First', 'Second'])
    expect(out).toContain('  tasks:\n    - name: Copy a file')
  })

  it('in handlers, keeps to the handlers', () => {
    const out = put(playbook, 15)
    const parsed = parse(out) as Array<{ handlers: Array<{ name: string }> }>
    expect(parsed[0]!.handlers.map((t) => t.name)).toEqual(['Restart', 'Copy a file'])
  })

  it('in the task file of a role (a list at indent 0), inserts at indent 0', () => {
    const role = '---\n- name: One\n  ansible.builtin.ping:\n\n'
    const out = put(role, 4)
    expect(
      out.startsWith(
        '---\n- name: One\n  ansible.builtin.ping:\n\n- name: Copy a file\n  ansible.builtin.copy:\n    src: a\n    dest: /tmp/a\n',
      ),
    ).toBe(true)
    expect((parse(out) as unknown[]).length).toBe(2)
  })

  it('in a block, goes inside the block, at its indent', () => {
    const text = `- hosts: all
  tasks:
    - name: Group
      block:
        - name: Inner
          ansible.builtin.ping:
        - name: Inner two
          ansible.builtin.ping:
      rescue:
        - name: Rescue
          ansible.builtin.ping:
`
    // On the line of "Inner" (6).
    const out = put(text, 6)
    const parsed = parse(out) as Array<{ tasks: Array<{ block: Array<{ name: string }> }> }>
    expect(parsed[0]!.tasks[0]!.block.map((t) => t.name)).toEqual([
      'Inner',
      'Copy a file',
      'Inner two',
    ])
    expect(out).toContain('        - name: Copy a file')
  })

  it('in an empty file, inserts the task as it is', () => {
    expect(put('', 1)).toBe(`${task}\n`)
    expect(put('\n', 1).startsWith(`${task}\n`)).toBe(true)
    expect(put('---\n', 2)).toBe(`---\n${task}\n`)
  })

  it('outside of any task (in vars), goes below the line at the indent of that line', () => {
    const text = '- hosts: all\n  vars:\n    a: 1\n  tasks: []\n'
    const plan = planTaskInsert(text, 3, task)
    expect(plan.line).toBe(4)
    expect(plan.text.startsWith('    - name: Copy a file')).toBe(true)
  })

  it('at the end of a text without a final line break, starts a new line', () => {
    const text = '- name: One\n  ansible.builtin.ping:'
    const plan = planTaskInsert(text, 2, task)
    expect(plan.atEnd).toBe(true)
    const out = apply(text, plan)
    expect((parse(out) as unknown[]).length).toBe(2)
    expect(out.endsWith('/tmp/a')).toBe(true)
  })

  it('handles Windows line breaks in the text', () => {
    const text = '- name: One\r\n  ansible.builtin.ping:\r\n\r\n'
    const out = put(text.replace(/\r/g, ''), 3)
    expect((parse(out) as unknown[]).length).toBe(2)
    expect(planTaskInsert(text, 3, task).line).toBe(3)
  })

  it('says where the new task starts, for the cursor', () => {
    const plan = planTaskInsert(playbook, 9, task)
    const out = apply(playbook, plan).split('\n')
    expect(out[plan.firstLine - 1]).toBe('    - name: Copy a file')
  })

  it('keeps comments of the snippet, and does not break a play with a task list under another key', () => {
    const withComment = '# note\n- name: A\n  ansible.builtin.ping:'
    const out = put(playbook, 11, withComment)
    expect(out).toContain('    # note\n    - name: A')
    expect(parse(out)).toBeTruthy()
  })
})
