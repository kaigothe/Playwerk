import { describe, expect, it } from 'vitest'
import { applyHits, planRename } from './rename'
import { files } from './fixtures'
import type { RenameKind, RenamePlan } from './types'

const options = { inventorySources: ['inventory/hosts.ini'] }

const plan = (kind: RenameKind, from: string, to: string, list = files): RenamePlan =>
  planRename(kind, from, to, list, options)

const places = (result: RenamePlan, path: string) =>
  result.hits
    .filter((hit) => hit.path === path)
    .map((hit) => `${hit.line}:${hit.column}:${hit.role}`)

describe('renaming a variable', () => {
  const result = plan('variable', 'port', 'http_port')

  it('finds definitions: vars, set_fact, defaults, group_vars, and INI inventories', () => {
    expect(places(result, 'roles/nginx/defaults/main.yml')).toEqual(['1:1:definition'])
    expect(places(result, 'group_vars/web.yml')).toEqual(['1:1:definition'])
    expect(places(result, 'inventory/hosts.ini')).toEqual(['2:7:definition', '4:1:definition'])
    const site = places(result, 'site.yml')
    expect(site).toContain('5:5:definition') // vars: port
    expect(site).toContain('24:9:definition') // set_fact: port
  })

  it('finds uses in Jinja and in bare expressions, but not attributes, filters or other names', () => {
    const site = result.hits.filter((hit) => hit.path === 'site.yml' && hit.role === 'use')
    const lines = site.map((hit) => `${hit.line}:${hit.column}`)
    expect(lines).toContain('6:19') // "{{ port }}"
    expect(lines).toContain('15:40') // when: … and port is defined
    expect(lines).toContain('21:77') // {{ port | int + 1 }}
    expect(lines).toContain('29:18') // "{{ port }} {{ item.port }}"
    // `item.port` and `hostvars[...].port` are attributes, `port_check` is another name.
    expect(site.some((hit) => hit.context.includes('item.port') && hit.column > 30)).toBe(false)
    expect(result.hits.some((hit) => hit.context.includes('port_check') && hit.length !== 4)).toBe(
      false,
    )
    expect(result.hits.every((hit) => hit.length === 4)).toBe(true)
  })

  it('does not take cacheable of set_fact, nor a longer name, for the variable', () => {
    expect(result.hits.some((hit) => hit.context.includes('cacheable'))).toBe(false)
    const check = plan('variable', 'port_check', 'probe')
    expect(check.hits.map((hit) => hit.role).sort()).toEqual(['register', 'use', 'use', 'use'])
  })

  it('renames the register and loop_var names', () => {
    expect(places(result, 'site.yml')).toContain('32:19:loop-var')
    const check = plan('variable', 'port_check', 'probe')
    expect(check.hits.find((hit) => hit.role === 'register')?.context).toContain('register')
  })

  it('warns about names in strings and about a name a loop makes up', () => {
    expect(result.notices.filter((notice) => notice.code === 'dynamic').map((n) => n.line)).toEqual(
      [21],
    )
    const template = result.notices.find((notice) => notice.path?.endsWith('nginx.conf.j2'))
    expect(template?.code).toBe('local')
    // The template is not touched: the name there is the loop's own.
    expect(places(result, 'roles/nginx/templates/nginx.conf.j2')).toEqual([])
  })

  it('applies to the text', () => {
    const defaults = files.find((file) => file.path === 'group_vars/web.yml')!
    const hits = result.hits.filter((hit) => hit.path === defaults.path)
    expect(applyHits(defaults.text, hits, 'http_port')).toBe(
      'http_port: 8000\nunrelated: "{{ port_check }}"\n',
    )
  })

  it('reports a conflict when the new name exists, and one when it is only used', () => {
    expect(plan('variable', 'port', 'other').conflicts).toEqual([
      { code: 'exists', count: 1, files: 1 },
    ])
    expect(plan('variable', 'port', 'ports').conflicts[0]?.code).toBe('used')
    expect(result.conflicts).toEqual([])
  })

  it('refuses names that cannot work', () => {
    expect(plan('variable', 'port', '').error).toBe('empty')
    expect(plan('variable', 'port', 'port').error).toBe('same')
    expect(plan('variable', 'port', 'my-port').error).toBe('invalid')
    expect(plan('variable', 'port', 'not').error).toBe('reserved')
    expect(plan('variable', 'port', 'item').error).toBe('reserved')
  })

  it('warns when the name is one Ansible uses', () => {
    const fact = plan('variable', 'ansible_host', 'address', [
      { path: 'host_vars/a.yml', text: 'ansible_host: 10.0.0.1\n' },
    ])
    expect(fact.notices.map((notice) => notice.code)).toContain('builtin')
  })

  it('does not read a vault file, and says so; nor a file that is no YAML', () => {
    const more = [
      ...files,
      { path: 'secret.yml', text: '$ANSIBLE_VAULT;1.1;AES256\n6162\n' },
      { path: 'broken.yml', text: 'port: [unclosed\n' },
    ]
    const codes = plan('variable', 'port', 'http_port', more).notices.map((notice) => notice.code)
    expect(codes).toContain('encrypted')
    expect(codes).toContain('unreadable')
  })

  it('takes the name of an encrypted value, which stands in the clear', () => {
    const vault = [
      {
        path: 'group_vars/all.yml',
        text: 'db_pass: !vault |\n  $ANSIBLE_VAULT;1.1;AES256\n  6162\n',
      },
    ]
    expect(plan('variable', 'db_pass', 'db_password', vault).hits).toHaveLength(1)
  })
})

describe('renaming a handler', () => {
  it('takes the handler, its listen topics and every notify', () => {
    const result = plan('handler', 'Restart nginx', 'Restart web server')
    expect(result.hits.map((hit) => `${hit.path}:${hit.line}:${hit.role}`)).toEqual([
      'roles/nginx/tasks/main.yml:6:notify',
      'roles/nginx/tasks/main.yml:12:notify',
      'site.yml:34:handler',
    ])
  })

  it('treats a listen topic like a handler name', () => {
    const result = plan('handler', 'web reload', 'reload web')
    expect(result.hits.map((hit) => hit.role).sort()).toEqual(['listen', 'notify'])
  })

  it('finds the handlers of a role file, and reports a taken name', () => {
    expect(plan('handler', 'Reload nginx', 'Reload').hits[0]?.role).toBe('handler')
    expect(plan('handler', 'Restart nginx', 'Reload nginx').conflicts[0]?.code).toBe('exists')
  })

  it('does not take a task of the same name that is no handler', () => {
    const list = [
      {
        path: 'a.yml',
        text: '- hosts: all\n  tasks:\n    - name: Restart\n      debug: {}\n  handlers:\n    - name: Other\n      debug: {}\n',
      },
    ]
    expect(plan('handler', 'Restart', 'X', list).hits).toEqual([])
  })
})

describe('renaming a tag', () => {
  it('takes the tag in lists, single values and comma lists, and nothing else', () => {
    const list = [
      ...files,
      { path: 'x.yml', text: '- debug: {}\n  tags: "web, proxy ,db"\n- debug:\n    msg: web\n' },
    ]
    const result = plan('tag', 'proxy', 'edge', list)
    expect(result.hits.map((hit) => `${hit.path}:${hit.line}:${hit.column}`)).toEqual([
      'roles/nginx/tasks/main.yml:8:9',
      'site.yml:9:19',
      'x.yml:2:15',
    ])
    expect(
      applyHits(
        list[7]!.text,
        result.hits.filter((hit) => hit.path === 'x.yml'),
        'edge',
      ),
    ).toBe('- debug: {}\n  tags: "web, edge ,db"\n- debug:\n    msg: web\n')
  })

  it('does not allow the tags that Ansible gives a meaning', () => {
    expect(plan('tag', 'web', 'never').error).toBe('reserved')
    expect(plan('tag', 'always', 'x').notices.map((n) => n.code)).toContain('special-tag')
  })
})
