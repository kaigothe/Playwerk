import { describe, expect, it } from 'vitest'
import { buildProjectModel } from '../project-model'
import { analyse, hasDynamicAccess, isReserved, type CleanupFinding } from './index'

function report(files: Record<string, string>): CleanupFinding[] {
  const list = Object.entries(files).map(([path, text]) => ({ path, text }))
  const model = buildProjectModel(
    list.filter((file) => /\.(ya?ml|j2)$/.test(file.path)),
    { inventorySources: ['inventory'] },
  )
  return analyse({ model, files: list })
}
const of = (findings: CleanupFinding[], kind: CleanupFinding['kind']) =>
  findings.filter((finding) => finding.kind === kind)
const names = (findings: CleanupFinding[]) =>
  findings.map((finding) => finding.name ?? finding.path)

describe('unused variables', () => {
  const base = {
    'inventory/group_vars/all.yml':
      'used_one: 1\nused_in_template: 2\nused_in_when: yes\nnever_read: 3\n',
    'site.yml': [
      '- hosts: all',
      '  tasks:',
      '    - ansible.builtin.debug:',
      '        msg: "{{ used_one }}"',
      '    - ansible.builtin.ping:',
      '      when: used_in_when',
      '',
    ].join('\n'),
    'templates/a.conf.j2': 'x={{ used_in_template }}\n',
  }

  it('reports what nothing reads, as certain, and leaves out what is read in a task, a condition or a template', () => {
    const found = of(report(base), 'unused-variable')
    expect(names(found)).toEqual(['never_read'])
    expect(found[0]).toMatchObject({
      certainty: 'sure',
      reason: 'no-use',
      path: 'inventory/group_vars/all.yml',
    })
  })

  it('never reports names Ansible reads itself', () => {
    const found = report({
      'inventory/group_vars/all.yml':
        'ansible_user: me\nansible_become: true\nansible_python_interpreter: /x\n',
    })
    expect(of(found, 'unused-variable')).toEqual([])
    expect(isReserved('ansible_host')).toBe(true)
    expect(isReserved('my_var')).toBe(false)
  })

  it('does not report a value that only a run knows (set_fact, register)', () => {
    const found = report({
      'site.yml': [
        '- hosts: all',
        '  tasks:',
        '    - ansible.builtin.set_fact:',
        '        computed: yes',
        '    - ansible.builtin.command: id',
        '      register: result',
        '',
      ].join('\n'),
    })
    expect(of(found, 'unused-variable')).toEqual([])
  })

  it('calls them "not certain" when a variable is reached by a computed name anywhere', () => {
    const found = of(
      report({
        ...base,
        'dyn.yml':
          "- hosts: all\n  tasks:\n    - ansible.builtin.debug:\n        msg: \"{{ lookup('vars', 'used_' + kind) }}\"\n",
      }),
      'unused-variable',
    )
    expect(found.map((finding) => [finding.name, finding.certainty, finding.reason])).toEqual([
      ['never_read', 'unsure', 'dynamic-access'],
    ])
  })

  it('calls an unused default of a role "not certain": other projects may use the role', () => {
    const found = of(
      report({
        'roles/web/defaults/main.yml': 'web_port: 80\n',
        'roles/web/tasks/main.yml': '- ansible.builtin.ping:\n',
      }),
      'unused-variable',
    )
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      name: 'web_port',
      certainty: 'unsure',
      reason: 'role-interface',
    })
  })

  it('finds a computed access in several spellings', () => {
    for (const text of [
      '{{ vars["a_" + b] }}',
      "{{ lookup('ansible.builtin.vars', n) }}",
      '{{ hostvars[h][k] }}',
    ]) {
      expect(hasDynamicAccess([{ path: 'a.yml', text }])).toBe(true)
    }
    expect(
      hasDynamicAccess([{ path: 'a.yml', text: '{{ hostvars[inventory_hostname].x }}' }]),
    ).toBe(false)
  })
})

describe('undefined variables', () => {
  it('reports a variable that is read and defined nowhere, always as "not certain"', () => {
    const found = of(
      report({
        'site.yml': [
          '- hosts: all',
          '  tasks:',
          '    - ansible.builtin.debug:',
          '        msg: "{{ ghost }} {{ ansible_os_family }} {{ inventory_hostname }} {{ item }}"',
          '',
        ].join('\n'),
      }),
      'undefined-variable',
    )
    expect(found.map((finding) => [finding.name, finding.certainty])).toEqual([['ghost', 'unsure']])
  })

  it('says a variable may sit in an encrypted file whose names are not known', () => {
    const files = [
      { path: 'group_vars/vault.yml', text: '$ANSIBLE_VAULT;1.1;AES256\n6162\n' },
      {
        path: 'site.yml',
        text: '- hosts: all\n  tasks:\n    - ansible.builtin.debug:\n        msg: "{{ vault_pw }}"\n',
      },
    ]
    const model = buildProjectModel(files, { inventorySources: [] })
    const found = of(analyse({ model, files }), 'undefined-variable')
    expect(found.map((finding) => [finding.name, finding.reason])).toEqual([
      ['vault_pw', 'encrypted-files'],
    ])
  })

  it('does not report a registered variable, a fact set earlier or a defined one', () => {
    const found = report({
      'inventory/group_vars/all.yml': 'known: 1\n',
      'site.yml': [
        '- hosts: all',
        '  tasks:',
        '    - ansible.builtin.command: id',
        '      register: out',
        '    - ansible.builtin.debug:',
        '        msg: "{{ out.stdout }} {{ known }}"',
        '',
      ].join('\n'),
    })
    expect(of(found, 'undefined-variable')).toEqual([])
  })
})

describe('redundant definitions', () => {
  it('reports a definition that repeats what group_vars/all already says', () => {
    const found = of(
      report({
        'inventory/group_vars/all.yml': 'port: 80\nmode: fast\n',
        'inventory/group_vars/web.yml': 'port: 80\nmode: slow\n',
        'site.yml':
          '- hosts: all\n  tasks:\n    - ansible.builtin.debug:\n        msg: "{{ port }} {{ mode }}"\n',
      }),
      'redundant-definition',
    )
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      name: 'port',
      path: 'inventory/group_vars/web.yml',
      certainty: 'sure',
      detail: 'inventory/group_vars/all.yml:1',
    })
  })

  it('leaves out other groups, expressions and values that differ only in quotes of a different value', () => {
    const found = of(
      report({
        'inventory/group_vars/db.yml': 'port: 80\nname: "{{ x }}"\n',
        'inventory/group_vars/web.yml': 'port: 80\nname: "{{ x }}"\n',
        'inventory/group_vars/all.yml': 'name: "{{ x }}"\nother: 1\n',
        'site.yml':
          '- hosts: all\n  tasks:\n    - ansible.builtin.debug:\n        msg: "{{ port }} {{ name }} {{ other }}"\n',
      }),
      'redundant-definition',
    )
    expect(found).toEqual([])
  })

  it('counts a role variable that repeats the role default as redundant', () => {
    const found = of(
      report({
        'roles/web/defaults/main.yml': 'web_port: 80\n',
        'roles/web/vars/main.yml': 'web_port: 80\n',
        'roles/web/tasks/main.yml': '- ansible.builtin.debug:\n    msg: "{{ web_port }}"\n',
      }),
      'redundant-definition',
    )
    expect(found.map((finding) => finding.path)).toEqual(['roles/web/vars/main.yml'])
  })
})

describe('unused roles', () => {
  const roles = {
    'roles/used/tasks/main.yml': '- ansible.builtin.ping:\n',
    'roles/viaplay/tasks/main.yml': '- ansible.builtin.ping:\n',
    'roles/viainclude/tasks/main.yml': '- ansible.builtin.ping:\n',
    'roles/dependency/tasks/main.yml': '- ansible.builtin.ping:\n',
    'roles/needs/meta/main.yml': 'dependencies:\n  - role: dependency\n',
    'roles/needs/tasks/main.yml': '- ansible.builtin.ping:\n',
    'roles/lonely/tasks/main.yml': '- ansible.builtin.ping:\n',
    'site.yml': [
      '- hosts: all',
      '  roles:',
      '    - used',
      '    - role: viaplay',
      '    - needs',
      '  tasks:',
      '    - ansible.builtin.include_role:',
      '        name: viainclude',
      '',
    ].join('\n'),
  }

  it('finds the role nothing names, and none that a play, an include or a dependency names', () => {
    expect(names(of(report(roles), 'unused-role'))).toEqual(['lonely'])
  })

  it('does not take a name inside the role itself for a use', () => {
    const found = of(
      report({ 'roles/self/tasks/main.yml': '# self\n- ansible.builtin.debug:\n    msg: self\n' }),
      'unused-role',
    )
    expect(names(found)).toEqual(['self'])
  })

  it('calls every unused role "not certain" when roles are picked by a computed name', () => {
    const found = of(
      report({
        ...roles,
        'dyn.yml':
          '- hosts: all\n  tasks:\n    - ansible.builtin.include_role:\n        name: "{{ which }}"\n',
      }),
      'unused-role',
    )
    expect(found.map((finding) => [finding.name, finding.certainty])).toEqual([
      ['lonely', 'unsure'],
    ])
  })
})

describe('unused templates and files', () => {
  const project = {
    'templates/used.conf.j2': 'a\n',
    'templates/orphan.conf.j2': 'b\n',
    'roles/web/templates/nginx.conf.j2': 'c\n',
    'roles/web/templates/unused.j2': 'd\n',
    'roles/web/files/script.sh': 'echo\n',
    'roles/web/files/README.md': 'notes\n',
    'roles/web/tasks/main.yml': [
      '- ansible.builtin.template:',
      '    src: nginx.conf.j2',
      '    dest: /etc/nginx.conf',
      '- ansible.builtin.copy:',
      '    src: script.sh',
      '    dest: /usr/local/bin/s',
      '',
    ].join('\n'),
    'site.yml':
      '- hosts: all\n  tasks:\n    - ansible.builtin.template:\n        src: used.conf.j2\n        dest: /x\n',
  }

  it('finds a template and a file nothing names, and skips a README', () => {
    const found = report(project)
    expect(names(of(found, 'unused-template')).sort()).toEqual(['orphan.conf.j2', 'unused.j2'])
    expect(of(found, 'unused-file')).toEqual([])
  })

  it('calls them "not certain" when a source is a computed path', () => {
    const found = of(
      report({
        ...project,
        'dyn.yml':
          '- hosts: all\n  tasks:\n    - ansible.builtin.template:\n        src: "{{ item }}.j2"\n        dest: /x\n',
      }),
      'unused-template',
    )
    expect(found.every((finding) => finding.certainty === 'unsure')).toBe(true)
    expect(found.length).toBe(2)
  })

  it('counts a template that another template includes as used', () => {
    const found = of(
      report({
        'templates/main.j2': '{% include "part.j2" %}\n',
        'templates/part.j2': 'p\n',
        'site.yml':
          '- hosts: all\n  tasks:\n    - ansible.builtin.template:\n        src: main.j2\n        dest: /x\n',
      }),
      'unused-template',
    )
    expect(found).toEqual([])
  })
})
