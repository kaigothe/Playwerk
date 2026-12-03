import { describe, expect, it } from 'vitest'
import { definitionFromProject } from './navigate'

const files = new Set([
  'roles/common/tasks/main.yml',
  'roles/webserver/tasks/main.yaml',
  'playbooks/roles/local/tasks/main.yml',
  'playbooks/more.yml',
  'tasks/shared.yml',
])
const exists = (path: string) => Promise.resolve(files.has(path))

const playbook = `- hosts: all
  roles:
    - common
    - role: webserver
    - { name: local, tags: [x] }
    - missing
  tasks:
    - name: Include a role
      ansible.builtin.include_role:
        name: common
    - name: Import a role
      import_role:
        name: webserver
    - name: Include tasks
      ansible.builtin.include_tasks: more.yml
    - name: Import tasks with a file key
      ansible.builtin.import_tasks:
        file: more.yml
    - name: Templated
      ansible.builtin.include_tasks: "{{ item }}.yml"
    - name: Not a file we have
      ansible.builtin.include_tasks: nowhere.yml
    - name: A module that is neither
      ansible.builtin.debug:
        msg: common
`

/** The place of the last character of `needle` in the playbook, 1-based: inside the value that ends it. */
function at(needle: string, nth = 0) {
  const lines = playbook.split('\n')
  let seen = 0
  for (let i = 0; i < lines.length; i++) {
    const column = lines[i]!.indexOf(needle)
    if (column !== -1 && seen++ === nth) return { line: i + 1, column: column + needle.length }
  }
  throw new Error(`not found: ${needle}`)
}

const go = (path: string, needle: string, nth = 0) => {
  const { line, column } = at(needle, nth)
  return definitionFromProject(path, playbook, line, column, exists)
}

describe('roles in a play', () => {
  it("goes from the name in the roles list to the role's tasks file", async () => {
    expect(await go('site.yml', '- common')).toEqual([
      { path: 'roles/common/tasks/main.yml', line: 1, column: 1 },
    ])
  })

  it('understands "- role: name" and a role given as a mapping, and .yaml', async () => {
    expect(await go('site.yml', 'webserver')).toEqual([
      { path: 'roles/webserver/tasks/main.yaml', line: 1, column: 1 },
    ])
  })

  it("looks next to the playbook first, then in the project's roles folder", async () => {
    expect(await go('playbooks/site.yml', 'local')).toEqual([
      { path: 'playbooks/roles/local/tasks/main.yml', line: 1, column: 1 },
    ])
    expect(await go('playbooks/site.yml', '- common')).toEqual([
      { path: 'roles/common/tasks/main.yml', line: 1, column: 1 },
    ])
  })

  it('has nowhere to go for a role that does not exist (it may come from a collection)', async () => {
    expect(await go('site.yml', 'missing')).toEqual([])
  })
})

describe('include_role and import_role', () => {
  it('goes from the role name, with or without the collection prefix', async () => {
    expect(await go('site.yml', 'name: common')).toEqual([
      { path: 'roles/common/tasks/main.yml', line: 1, column: 1 },
    ])
    expect(await go('site.yml', 'name: webserver')).toEqual([
      { path: 'roles/webserver/tasks/main.yaml', line: 1, column: 1 },
    ])
  })

  it('does nothing on the key "name:" itself, or on the module name', async () => {
    const { line } = at('name: common')
    expect(await definitionFromProject('site.yml', playbook, line, 10, exists)).toEqual([])
    expect(await go('site.yml', 'include_role')).toEqual([])
  })
})

describe('include_tasks, import_tasks', () => {
  it('goes to the file, relative to the file that names it', async () => {
    expect(await go('playbooks/site.yml', 'more.yml')).toEqual([
      { path: 'playbooks/more.yml', line: 1, column: 1 },
    ])
  })

  it('understands the "file:" form', async () => {
    expect(await go('playbooks/site.yml', 'more.yml', 1)).toEqual([
      { path: 'playbooks/more.yml', line: 1, column: 1 },
    ])
  })

  it('does not follow a template, a missing file, or a path that leaves the project', async () => {
    expect(await go('site.yml', '{{ item }}')).toEqual([])
    expect(await go('site.yml', 'nowhere.yml')).toEqual([])
    const text =
      '- hosts: all\n  tasks:\n    - ansible.builtin.include_tasks: ../outside.yml\n    - ansible.builtin.include_tasks: /etc/passwd\n'
    expect(
      await definitionFromProject('a/site.yml', text, 3, 45, () => Promise.resolve(true)),
    ).toEqual([])
    expect(
      await definitionFromProject('a/site.yml', text, 4, 45, () => Promise.resolve(true)),
    ).toEqual([])
  })
})

describe('everything else', () => {
  it('has nothing for another module, or for text that is not on a name', async () => {
    expect(await go('site.yml', 'msg: common')).toEqual([])
    expect(await definitionFromProject('site.yml', playbook, 1, 1, exists)).toEqual([])
  })

  it('has nothing for a file that does not parse', async () => {
    expect(await definitionFromProject('site.yml', '- hosts: [unclosed\n', 1, 5, exists)).toEqual(
      [],
    )
  })
})
