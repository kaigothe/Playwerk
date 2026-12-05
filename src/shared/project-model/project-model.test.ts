import { describe, expect, it } from 'vitest'
import { buildProjectModel, ProjectIndex, type ModelOptions, type VarDefinition } from './index'
import { namesInExpression } from './jinja'
import { classifyPath } from './classify'

const options: ModelOptions = { inventorySources: ['inventory/hosts.yml'] }
const files = (record: Record<string, string>) =>
  Object.entries(record).map(([path, text]) => ({ path, text }))
const model = (record: Record<string, string>, opts = options) =>
  buildProjectModel(files(record), opts)
const find = (definitions: VarDefinition[], name: string) =>
  definitions.filter((definition) => definition.name === name)

describe('group_vars and host_vars', () => {
  const result = model({
    'inventory/group_vars/all.yml': 'app_env: unknown\nhttp_port: 80\n',
    'inventory/group_vars/dev.yml': '# a comment\nhttp_port: 8080\n',
    'inventory/group_vars/prod/main.yml': 'app_env: prod\n',
    'inventory/host_vars/web-1.yml': 'http_port: 443\n',
    'group_vars/all.yml': 'http_port: 81\n',
    'host_vars/web-1.yml': 'http_port: 444\n',
  })

  it('finds each definition with file, line, level and scope', () => {
    expect(
      find(result.definitions, 'app_env').map((d) => [d.path, d.line, d.source, d.scope]),
    ).toEqual([
      ['inventory/group_vars/all.yml', 1, 'inventory-dir-group-all', { kind: 'all' }],
      [
        'inventory/group_vars/prod/main.yml',
        1,
        'inventory-dir-group',
        { kind: 'group', name: 'prod' },
      ],
    ])
    expect(find(result.definitions, 'http_port').map((d) => [d.path, d.line, d.source])).toEqual([
      ['group_vars/all.yml', 1, 'playbook-dir-group-all'],
      ['host_vars/web-1.yml', 1, 'playbook-dir-host'],
      ['inventory/group_vars/all.yml', 2, 'inventory-dir-group-all'],
      ['inventory/group_vars/dev.yml', 2, 'inventory-dir-group'],
      ['inventory/host_vars/web-1.yml', 1, 'inventory-dir-host'],
    ])
  })

  it('tells the inventory’s group_vars from the playbook’s by where the folder is', () => {
    expect(classifyPath('inventory/group_vars/dev.yml', options)).toMatchObject({
      place: 'inventory',
    })
    expect(classifyPath('group_vars/dev.yml', options)).toMatchObject({ place: 'playbook' })
    expect(classifyPath('playbooks/group_vars/dev.yml', options)).toMatchObject({
      place: 'playbook',
    })
    expect(classifyPath('inventory/prod/group_vars/x/y.yaml', options)).toMatchObject({
      kind: 'group-vars',
      group: 'x',
      place: 'inventory',
    })
  })

  it('holds the value as a person reads it, cut short, and marks an expression', () => {
    const r = model({
      'group_vars/all.yml': `url: "http://{{ host }}:{{ port }}/path"\nname: 'plain'\nports:\n  - 80\n  - "443"\n  - web\nnested:\n  - a: 1\nlong: ${'x'.repeat(200)}\n`,
    })
    expect(find(r.definitions, 'url')[0]).toMatchObject({
      isExpression: true,
      value: 'http://{{ host }}:{{ port }}/path',
    })
    // No quotes around a string, a list of plain values in one line; anything involved as written.
    expect(find(r.definitions, 'name')[0]!.value).toBe('plain')
    expect(find(r.definitions, 'ports')[0]!.value).toBe('[80, 443, web]')
    expect(find(r.definitions, 'nested')[0]!.value).toBe('- a: 1')
    expect(find(r.definitions, 'long')[0]!.value.length).toBeLessThanOrEqual(80)
  })
})

describe('roles', () => {
  it('reads role defaults and role vars, also in a folder main/', () => {
    const r = model({
      'roles/web/defaults/main.yml': 'port: 80\n',
      'roles/web/vars/main.yml': 'user: www\n',
      'roles/db/defaults/main/a.yml': 'size: 10\n',
      'roles/web/tasks/main.yml': '- name: x\n  debug: msg=1\n',
    })
    expect(r.definitions.map((d) => [d.name, d.source, d.scope])).toEqual([
      ['size', 'role-defaults', { kind: 'role', name: 'db' }],
      ['port', 'role-defaults', { kind: 'role', name: 'web' }],
      ['user', 'role-vars', { kind: 'role', name: 'web' }],
    ])
  })
})

describe('a YAML inventory', () => {
  const r = model({
    'inventory/hosts.yml': `all:
  vars:
    ansible_user: deploy
  children:
    web:
      vars:
        http_port: 8080
      hosts:
        web-1:
          ansible_host: 10.0.0.1
        web-2:
`,
  })

  it('reads the vars of groups (all too) and of hosts', () => {
    expect(r.definitions.map((d) => [d.name, d.line, d.source, d.scope])).toEqual([
      ['ansible_user', 3, 'inventory-file-group', { kind: 'all' }],
      ['http_port', 7, 'inventory-file-group', { kind: 'group', name: 'web' }],
      ['ansible_host', 10, 'inventory-file-host', { kind: 'host', name: 'web-1' }],
    ])
  })

  it('reads an inventory in a folder of its own through the source option', () => {
    expect(
      model({ 'inv/hosts.yml': 'all:\n  vars:\n    x: 1\n' }, { inventorySources: ['inv'] })
        .definitions,
    ).toEqual([])
    expect(
      model(
        { 'inv/hosts.yml': 'all:\n  vars:\n    x: 1\n' },
        { inventorySources: ['inv/hosts.yml'] },
      ).definitions,
    ).toHaveLength(1)
  })
})

describe('playbooks', () => {
  const playbook = `- name: Web
  hosts: web
  vars:
    app: demo
  vars_files:
    - vars/extra.yml
    - "vars/{{ env }}.yml"
  vars_prompt:
    - name: release
      prompt: Which one?
  roles:
    - common
    - role: webserver
      http_port: 9090
    - { role: db, db_name: main, tags: [db] }
  pre_tasks:
    - name: Pre
      ansible.builtin.set_fact:
        computed: "{{ app }}-1"
        cacheable: true
  tasks:
    - name: A task
      ansible.builtin.debug:
        msg: "{{ app }} {{ computed }}"
      register: result
      vars:
        local_var: 1
      when: result is defined and flag
    - block:
        - name: Inside
          ansible.builtin.include_vars: vars/more.yml
      vars:
        block_var: 2
    - name: Dynamic include
      ansible.builtin.include_vars: "{{ which }}.yml"
`
  const r = model({
    'site.yml': playbook,
    'vars/extra.yml': 'from_file: 1\n',
    'vars/more.yml': 'more_var: 2\n',
  })
  const by = (name: string) => find(r.definitions, name)[0]!

  it('reads play vars, vars_files, vars_prompt and role parameters', () => {
    expect(by('app')).toMatchObject({
      source: 'play-vars',
      line: 4,
      certainty: 'static',
      scope: { kind: 'play', play: 'Web' },
    })
    expect(by('from_file')).toMatchObject({
      source: 'play-vars-files',
      path: 'vars/extra.yml',
      line: 1,
      scope: { kind: 'play', play: 'Web' },
    })
    expect(by('release')).toMatchObject({ source: 'play-vars-prompt', certainty: 'dynamic' })
    expect(by('http_port')).toMatchObject({
      source: 'role-params',
      scope: { kind: 'role', name: 'webserver' },
      line: 14,
    })
    expect(by('db_name')).toMatchObject({
      source: 'role-params',
      scope: { kind: 'role', name: 'db' },
    })
    expect(find(r.definitions, 'tags')).toEqual([]) // a role keyword, not a parameter
  })

  it('marks what only a run decides as dynamic: set_fact, register, include_vars, names made with Jinja', () => {
    expect(by('computed')).toMatchObject({ source: 'set-fact', certainty: 'dynamic' })
    expect(find(r.definitions, 'cacheable')).toEqual([])
    expect(by('result')).toMatchObject({ source: 'set-fact', certainty: 'dynamic' })
    expect(by('more_var')).toMatchObject({
      source: 'include-vars',
      path: 'vars/more.yml',
      certainty: 'dynamic',
    })
    const computed = r.definitions.filter(
      (d) => d.certainty === 'dynamic' && d.name.startsWith('('),
    )
    expect(computed.map((d) => d.name)).toEqual([
      '(vars_files vars/{{ env }}.yml)',
      '(include_vars "{{ which }}.yml")',
    ])
    const jinjaName = model({ 'group_vars/all.yml': '"{{ prefix }}_port": 80\n' }).definitions[0]!
    expect(jinjaName).toMatchObject({ certainty: 'dynamic', reason: 'the name is made with Jinja' })
  })

  it('reads task and block vars with their scope', () => {
    expect(by('local_var')).toMatchObject({
      source: 'task-vars',
      scope: { kind: 'task', line: 22 },
    })
    expect(by('block_var')).toMatchObject({ source: 'block-vars', scope: { kind: 'block' } })
  })

  it('finds uses in Jinja and in conditions', () => {
    const used = (name: string) =>
      r.usages.filter((u) => u.name === name).map((u) => [u.line, u.context])
    expect(used('app')).toEqual([
      [19, 'jinja'],
      [24, 'jinja'],
    ])
    expect(used('computed')).toEqual([[24, 'jinja']])
    expect(used('flag')).toEqual([[28, 'when']])
    expect(used('result')).toEqual([[28, 'when']])
    expect(r.usages.map((u) => u.name)).not.toContain('defined')
  })
})

describe('encrypted values and files', () => {
  it('keeps an encrypted value as a variable whose value is not known', () => {
    const r = model({
      'group_vars/all.yml':
        'db_password: !vault |\n  $ANSIBLE_VAULT;1.1;AES256\n  6162\nplain: 1\n',
    })
    expect(r.definitions.map((d) => [d.name, d.certainty, d.value])).toEqual([
      ['db_password', 'encrypted', ''],
      ['plain', 'static', '1'],
    ])
    expect(r.problems).toEqual([])
  })

  it('lists a file that is encrypted as a whole, without reading it', () => {
    const r = model({ 'inventory/group_vars/prod/vault.yml': '$ANSIBLE_VAULT;1.1;AES256\n6162\n' })
    expect(r.encryptedFiles).toEqual(['inventory/group_vars/prod/vault.yml'])
    expect(r.definitions).toEqual([])
  })
})

describe('uses in templates and plain files', () => {
  it('finds names in Jinja of a template, leaving out keywords, filters, attributes and strings', () => {
    const r = model({
      'templates/app.conf.j2':
        'port = {{ http_port | default(80) }}\n{% if env == "prod" and debug_mode %}\nuser {{ app.user }} {{ "literal_name" }}\n{% endif %}\n{% for host in groups["web"] %}{{ host }}{% endfor %}\n',
    })
    expect(r.usages.map((u) => [u.name, u.line, u.context])).toEqual([
      ['http_port', 1, 'template'],
      ['env', 2, 'template'],
      ['debug_mode', 2, 'template'],
      ['app', 3, 'template'],
      ['groups', 5, 'template'],
    ])
  })

  it('does not take a comment for a use', () => {
    expect(
      model({ 'group_vars/all.yml': '# {{ commented }}\nname: "{{ used }}"\n' }).usages.map(
        (u) => u.name,
      ),
    ).toEqual(['used'])
  })

  it('knows how names are found in an expression', () => {
    expect(namesInExpression("foo.bar and baz['x'] or not qux | length > 2")).toEqual([
      'foo',
      'baz',
      'qux',
    ])
    expect(namesInExpression("lookup('env', 'HOME') | default(fallback)")).toEqual(['fallback'])
    expect(namesInExpression('item.name in group_names')).toEqual(['group_names'])
    expect(namesInExpression('x is defined and y is not none')).toEqual(['x', 'y'])
    expect(namesInExpression('[a, b] | join(sep)')).toEqual(['a', 'b', 'sep'])
  })
})

describe('files that cannot be read', () => {
  it('are listed with the first line of the error, and the rest is still read', () => {
    const r = model({ 'group_vars/broken.yml': 'a: [1, 2\n', 'group_vars/ok.yml': 'b: 1\n' })
    expect(r.problems).toHaveLength(1)
    expect(r.problems[0]).toMatchObject({ path: 'group_vars/broken.yml' })
    expect(r.definitions.map((d) => d.name)).toEqual(['b'])
  })
})

describe('keeping the model up to date', () => {
  it('reads again only the file that changed, and drops a deleted one', () => {
    const index = new ProjectIndex(options)
    index.update('group_vars/all.yml', 'a: 1\n')
    index.update('group_vars/dev.yml', 'b: 1\n')
    expect(index.model.definitions.map((d) => d.name)).toEqual(['a', 'b'])
    index.update('group_vars/all.yml', 'a: 1\nc: 3\n')
    expect(index.model.definitions.map((d) => d.name)).toEqual(['a', 'c', 'b'])
    index.update('group_vars/dev.yml', undefined)
    expect(index.model.definitions.map((d) => d.name)).toEqual(['a', 'c'])
  })

  it('follows a file named by vars_files when that file changes', () => {
    const index = new ProjectIndex(options)
    index.update('site.yml', '- hosts: all\n  vars_files:\n    - v.yml\n  tasks: []\n')
    expect(index.model.definitions).toEqual([])
    index.update('v.yml', 'x: 1\n')
    expect(index.model.definitions.map((d) => [d.name, d.source])).toEqual([
      ['x', 'play-vars-files'],
    ])
  })

  it('looks at every file again when the inventory sources change', () => {
    const index = new ProjectIndex({ inventorySources: [] })
    index.update('inv/group_vars/all.yml', 'a: 1\n')
    expect(index.model.definitions[0]!.source).toBe('playbook-dir-group-all')
    index.setOptions({ inventorySources: ['inv/hosts.yml'] })
    expect(index.model.definitions[0]!.source).toBe('inventory-dir-group-all')
  })
})

describe('speed', () => {
  it('indexes a project of 500 YAML files in well under 3 seconds, and takes a change in under 200 ms', () => {
    const record: Record<string, string> = {}
    for (let i = 0; i < 500; i++) {
      const lines = Array.from(
        { length: 30 },
        (_, n) => `var_${i}_${n}: "value {{ other_${n} }}"`,
      ).join('\n')
      record[`group_vars/g${i}.yml`] = lines
    }
    const index = new ProjectIndex(options)
    const started = performance.now()
    for (const [path, text] of Object.entries(record)) index.update(path, text)
    const built = index.model
    const elapsed = performance.now() - started
    expect(built.definitions).toHaveLength(15000)
    expect(elapsed).toBeLessThan(3000)

    const changeStarted = performance.now()
    index.update('group_vars/g7.yml', `${record['group_vars/g7.yml']}\nextra: 1\n`)
    expect(index.model.definitions).toHaveLength(15001)
    expect(performance.now() - changeStarted).toBeLessThan(200)
  })
})
