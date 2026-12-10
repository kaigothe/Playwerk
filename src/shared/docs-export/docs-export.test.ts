import { describe, expect, it } from 'vitest'
import { buildProjectDocs, type DocFile } from './model'
import { README_END, README_START, renderRoleReadme, renderSite, updateReadme } from './render'

const files: DocFile[] = [
  {
    path: 'roles/nginx/meta/argument_specs.yml',
    text: [
      'argument_specs:',
      '  main:',
      '    short_description: Installs and configures nginx.',
      '    options:',
      '      nginx_port:',
      '        type: int',
      '        default: 80',
      '        description: The port nginx listens on.',
      '      nginx_server_name:',
      '        type: str',
      '        required: true',
      '        description: The name of the server | with a pipe.',
      '',
    ].join('\n'),
  },
  {
    path: 'roles/nginx/defaults/main.yml',
    text: ['#| Whether TLS is switched on.', 'nginx_tls: false', 'nginx_port: 80', ''].join('\n'),
  },
  { path: 'roles/nginx/meta/main.yml', text: 'dependencies:\n  - role: common\n  - users\n' },
  {
    path: 'roles/nginx/tasks/main.yml',
    text: '- name: a\n  ansible.builtin.ping:\n- name: b\n  ansible.builtin.ping:\n',
  },
  { path: 'roles/nginx/handlers/main.yml', text: '- name: reload\n  ansible.builtin.ping:\n' },
  { path: 'roles/common/tasks/main.yml', text: '- ansible.builtin.ping:\n' },
  {
    path: 'site.yml',
    text: [
      '- name: Web <servers>',
      '  hosts: webserver',
      '  roles:',
      '    - nginx',
      '  tasks:',
      '    - name: Say hello',
      '      ansible.builtin.debug:',
      '        msg: hi',
      '',
    ].join('\n'),
  },
  {
    path: 'inventory/hosts.yml',
    text: 'all:\n  children:\n    webserver:\n      hosts:\n        web1:\n        web2:\n',
  },
  { path: 'inventory/group_vars/webserver.yml', text: 'nginx_port: 8080\n' },
  { path: 'inventory/legacy.ini', text: '[old]\nhost\n' },
  {
    path: 'docs/variables.yml',
    text: 'variables:\n  nginx_port:\n    description: Where nginx listens.\n',
  },
]

const docs = buildProjectDocs('demo', files)

describe('buildProjectDocs', () => {
  it('describes a role from its argument specs, defaults, #| comments and meta', () => {
    const role = docs.roles.find((entry) => entry.name === 'nginx')!
    expect(role.purpose).toBe('Installs and configures nginx.')
    expect(
      role.variables.map((variable) => [
        variable.name,
        variable.type,
        variable.default,
        variable.required,
        variable.from,
      ]),
    ).toEqual([
      ['nginx_port', 'int', '80', false, ['argument_specs', 'defaults']],
      ['nginx_server_name', 'str', '', true, ['argument_specs']],
      ['nginx_tls', '', 'false', false, ['defaults']],
    ])
    expect(role.variables.find((variable) => variable.name === 'nginx_tls')!.description).toBe(
      'Whether TLS is switched on.',
    )
    expect(role.dependencies).toEqual(['common', 'users'])
    expect([role.tasks, role.handlers]).toEqual([2, 1])
    expect(role.example).toBe(
      '- hosts: all\n  roles:\n    - role: nginx\n      nginx_server_name: "…"',
    )
  })

  it('reads playbooks, the inventory (YAML only) and the variables with their origin', () => {
    expect(docs.playbooks).toEqual([
      {
        path: 'site.yml',
        plays: [
          { name: 'Web <servers>', hosts: 'webserver', roles: ['nginx'], tasks: ['Say hello'] },
        ],
      },
    ])
    expect(docs.inventory.groups).toEqual([
      { name: 'all', hosts: [], children: ['webserver'] },
      { name: 'webserver', hosts: ['web1', 'web2'], children: [] },
    ])
    expect(docs.inventory.unreadable).toEqual(['inventory/legacy.ini'])
    const port = docs.variables.find((variable) => variable.name === 'nginx_port')!
    expect(port.description).toBe('Where nginx listens.')
    expect(port.definitions.map((definition) => `${definition.path}:${definition.line}`)).toEqual([
      'inventory/group_vars/webserver.yml:1',
      'roles/nginx/defaults/main.yml:3',
    ])
  })
})

describe('the role README', () => {
  const role = docs.roles.find((entry) => entry.name === 'nginx')!

  it('is a golden text: purpose, table, dependencies, example', () => {
    expect(renderRoleReadme(role, 'de')).toBe(
      [
        README_START,
        '<!-- Erzeugt von Playwerk. Änderungen in diesem Bereich gehen beim nächsten Export verloren; Text außerhalb bleibt. -->',
        '',
        '# nginx',
        '',
        'Installs and configures nginx.',
        '',
        '## Variablen',
        '',
        '| Name | Typ | Standard | Pflicht | Beschreibung |',
        '| --- | --- | --- | --- | --- |',
        '| `nginx_port` | int | `80` |  | The port nginx listens on. |',
        '| `nginx_server_name` | str |  | ✓ | The name of the server \\| with a pipe. |',
        '| `nginx_tls` |  | `false` |  | Whether TLS is switched on. |',
        '',
        '## Abhängigkeiten',
        '',
        '- common',
        '- users',
        '',
        '## Beispiel-Playbook',
        '',
        '```yaml',
        '- hosts: all',
        '  roles:',
        '    - role: nginx',
        '      nginx_server_name: "…"',
        '```',
        README_END,
        '',
      ].join('\n'),
    )
  })

  it('speaks English when asked, and says so when a role has no variables', () => {
    const text = renderRoleReadme({ ...role, variables: [], dependencies: [], purpose: '' }, 'en')
    expect(text).toContain('## Variables')
    expect(text).toContain('The role has no documented variables.')
    expect(text).toContain('## Dependencies\n\nnone')
  })
})

describe('updateReadme', () => {
  const generated = renderRoleReadme(docs.roles[1]!, 'en')

  it('creates a README when there is none', () => {
    expect(updateReadme(undefined, generated)).toBe(generated)
    expect(updateReadme('  \n', generated)).toBe(generated)
  })

  it('appends the section to a README without markers and keeps all its text', () => {
    const own = '# My notes\n\nWritten by hand.\n'
    const text = updateReadme(own, generated)
    expect(text.startsWith(own.trimEnd())).toBe(true)
    expect(text).toContain(README_START)
    expect(text.endsWith(`${README_END}\n`)).toBe(true)
  })

  it('replaces only what is between the markers, and the text outside stays byte for byte', () => {
    const before = 'Intro written by hand.\n\n'
    const after = '\n\nFooter written by hand.\n'
    const existing = `${before}${README_START}\nold generated text\n${README_END}${after}`
    const text = updateReadme(existing, generated)
    expect(text.startsWith(before)).toBe(true)
    expect(text.endsWith(after)).toBe(true)
    expect(text).not.toContain('old generated text')
    // A second export changes nothing.
    expect(updateReadme(text, generated)).toBe(text)
  })
})

describe('the HTML site', () => {
  const site = renderSite(docs, 'de')

  it('has a page for each part, linked among each other', () => {
    expect(Object.keys(site).sort()).toEqual([
      'index.html',
      'inventory.html',
      'playbooks.html',
      'roles.html',
      'variables.html',
    ])
    for (const html of Object.values(site)) {
      for (const page of Object.keys(site)) expect(html).toContain(`href="${page}"`)
    }
    expect(site['roles.html']).toContain('id="role-nginx"')
    expect(site['playbooks.html']).toContain('href="roles.html#role-nginx"')
    expect(site['inventory.html']).toContain('<code>web1</code>')
    expect(site['variables.html']).toContain('inventory/group_vars/webserver.yml:1')
  })

  it('reads offline: no script, no outside address, no external stylesheet', () => {
    for (const html of Object.values(site)) {
      expect(html).not.toMatch(/<script/i)
      expect(html).not.toMatch(/(?:src|href)="(?:https?:)?\/\//i)
      expect(html).not.toMatch(/<link\b/i)
      expect(html).not.toMatch(/@import|url\(/)
    }
  })

  it('escapes what it takes from the project', () => {
    expect(site['playbooks.html']).toContain('Web &lt;servers&gt;')
    expect(site['playbooks.html']).not.toContain('Web <servers>')
    const hostile = buildProjectDocs('<img src=x onerror=alert(1)>', [
      {
        path: 'roles/x/meta/argument_specs.yml',
        text: 'argument_specs:\n  main:\n    options:\n      a:\n        description: "<script>alert(1)</script>"\n',
      },
    ])
    const html = renderSite(hostile, 'en')
    expect(html['roles.html']).not.toContain('<script>')
    expect(html['index.html']).not.toContain('<img')
  })
})
