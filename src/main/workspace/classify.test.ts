import { describe, expect, it } from 'vitest'
import { classifyEntry, needsHead } from './classify'

const play = '---\n- name: Base\n  hosts: all\n  tasks: []\n'

describe('classifyEntry', () => {
  it.each([
    ['roles/common', true, 'role'],
    ['roles', true, 'directory'],
    ['roles/common/tasks', true, 'directory'],
    ['playbooks', true, 'directory'],
    ['inventory', true, 'directory'],
  ] as const)('folder %s is %s', (path, isDirectory, expected) => {
    expect(classifyEntry(path, isDirectory)).toBe(expected)
  })

  it.each([
    ['site.yml', play, 'playbook'],
    ['playbooks/ping.yml', play, 'playbook'],
    ['playbooks/deploy.yaml', '- hosts: web\n  roles: [x]\n', 'playbook'],
    // A yml file without plays is not a playbook.
    ['requirements.yml', 'collections:\n  - name: a.b\n', 'file'],
    ['playbooks/vars.yml', 'foo: bar\n', 'file'],
    // Inside a role the files are tasks, handlers and variables, never playbooks.
    ['roles/common/tasks/main.yml', '- hosts: all\n', 'file'],
    // Deeper playbooks are not guessed at.
    ['misc/deep/play.yml', play, 'file'],
  ] as const)('%s is %s', (path, head, expected) => {
    expect(classifyEntry(path, false, head)).toBe(expected)
  })

  it.each([
    ['inventory/hosts.yml', 'inventory'],
    ['inventory/group_vars/all.yml', 'inventory'],
    ['inventories/prod/hosts.ini', 'inventory'],
    ['hosts', 'inventory'],
    ['hosts.ini', 'inventory'],
    ['inventory.yml', 'inventory'],
    ['group_vars/web.yml', 'inventory'],
    ['host_vars/web-01.yml', 'inventory'],
  ] as const)('%s is an inventory file', (path, expected) => {
    expect(classifyEntry(path, false, '')).toBe(expected)
  })

  it('recognises vault files by their header, wherever they are and whatever they are called', () => {
    const header = '$ANSIBLE_VAULT;1.1;AES256\n6162'
    expect(classifyEntry('inventory/group_vars/prod/vault.yml', false, header)).toBe('vault')
    expect(classifyEntry('secrets.yml', false, header)).toBe('vault')
    expect(classifyEntry('roles/x/vars/secret.txt', false, header)).toBe('vault')
  })

  it('does not call a file a vault just because of its name', () => {
    expect(classifyEntry('vault.yml', false, 'foo: bar\n')).toBe('file')
  })

  it('recognises templates and configuration', () => {
    expect(classifyEntry('roles/web/templates/nginx.conf.j2', false)).toBe('template')
    expect(classifyEntry('ansible.cfg', false)).toBe('config')
    expect(classifyEntry('.playwerk/project.json', false)).toBe('config')
    // Only at the top: a file of that name elsewhere is just a file.
    expect(classifyEntry('docs/ansible.cfg', false)).toBe('file')
    expect(classifyEntry('docs/.playwerk/project.json', false)).toBe('file')
  })

  it('treats plain files as files', () => {
    expect(classifyEntry('README.md', false)).toBe('file')
    expect(classifyEntry('scripts/run.sh', false)).toBe('file')
  })
})

describe('needsHead', () => {
  it('asks for the beginning of YAML files and of anything called vault, nothing else', () => {
    expect(needsHead('site.yml', false)).toBe(true)
    expect(needsHead('a/b.yaml', false)).toBe(true)
    expect(needsHead('secrets/vault.txt', false)).toBe(true)
    expect(needsHead('README.md', false)).toBe(false)
    expect(needsHead('roles/x', true)).toBe(false)
    expect(needsHead('image.png', false)).toBe(false)
  })
})
