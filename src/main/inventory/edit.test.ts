import { describe, expect, it } from 'vitest'
import { diffLines } from './diff'
import {
  addGroup,
  addHost,
  addHostToGroup,
  coerceValue,
  groupsOfHost,
  InventoryEditError,
  loadInventory,
  moveGroup,
  moveHost,
  removeGroup,
  removeHost,
  renameGroup,
  serialize,
  setHostVars,
} from './edit'

const source = `# Test inventory: environments and roles.
all:
  children:
    dev:
      hosts:
        dev-web-01: # the first one
        dev-db-01:
    prod:
      hosts:
        prod-web-01:
          http_port: 443
    webservers:
      hosts:
        dev-web-01:
        prod-web-01:
`

/** What changed: the lines that were added (+) and removed (-), nothing else. */
function changes(before: string, after: string): string[] {
  return diffLines(before, after)
    .filter((line) => line.kind !== 'same')
    .map((line) => `${line.kind === 'add' ? '+' : '-'}${line.text}`)
}

function edit(change: (doc: ReturnType<typeof loadInventory>) => void, text = source): string {
  const doc = loadInventory(text)
  change(doc)
  return serialize(doc)
}

describe('adding a host', () => {
  it('adds one line, and leaves comments and everything else as it was', () => {
    const after = edit((doc) => addHost(doc, 'dev-app-01', 'dev'))
    expect(changes(source, after)).toEqual(['+        dev-app-01:'])
    expect(after).toContain('# the first one')
  })

  it('adds a host with connection data and variables', () => {
    const after = edit((doc) =>
      addHost(doc, 'dev-app-01', 'dev', {
        ansible_host: '10.0.0.5',
        ansible_port: 2222,
        role: 'app',
      }),
    )
    expect(changes(source, after)).toEqual([
      '+        dev-app-01:',
      '+          ansible_host: 10.0.0.5',
      '+          ansible_port: 2222',
      '+          role: app',
    ])
  })

  it('puts a host without group below all', () => {
    const after = edit((doc) => addHost(doc, 'loose-01', undefined))
    expect(changes(source, after)).toEqual(['+  hosts:', '+    loose-01:'])
    expect(groupsOfHost(loadInventory(after), 'loose-01')).toEqual(['all'])
  })

  it('creates the hosts section of a group that had none', () => {
    const after = edit(
      (doc) => addHost(doc, 'x-1', 'webservers'),
      source.replace(/ {4}webservers:[\s\S]*$/, '    webservers:\n'),
    )
    expect(after).toContain('    webservers:\n      hosts:\n        x-1:')
  })

  it.each(['', 'a b', 'a/b', '-x', 'a;b', 'x'.repeat(300)])('refuses the host name %j', (name) => {
    expect(() => edit((doc) => addHost(doc, name, 'dev'))).toThrow(InventoryEditError)
  })

  it('refuses a host that exists, and a group that does not', () => {
    expect(() => edit((doc) => addHost(doc, 'dev-web-01', 'prod'))).toThrow(/already exists/)
    expect(() => edit((doc) => addHost(doc, 'new', 'nope'))).toThrow(/does not exist/)
  })

  it('does not take values as YAML: a name that looks like a tag stays text', () => {
    const after = edit((doc) => addHost(doc, 'h-1', 'dev', { note: '!!python/object x' }))
    expect(loadInventory(after).toJS().all.children.dev.hosts['h-1'].note).toBe('!!python/object x')
  })
})

describe('changing a host', () => {
  it('sets, changes and removes variables where the host is written', () => {
    const after = edit((doc) =>
      setHostVars(doc, 'prod-web-01', { http_port: 8443, ansible_user: 'deploy' }),
    )
    expect(changes(source, after)).toEqual([
      '-          http_port: 443',
      '+          http_port: 8443',
      '+          ansible_user: deploy',
    ])
    const removed = edit((doc) => setHostVars(doc, 'prod-web-01', { http_port: null }))
    expect(changes(source, removed)).toEqual(['-          http_port: 443'])
    expect(removed).toContain('        prod-web-01:\n')
  })

  it('adds a host to another group, and takes it out of one', () => {
    const added = edit((doc) => addHostToGroup(doc, 'dev-db-01', 'prod'))
    expect(groupsOfHost(loadInventory(added), 'dev-db-01')).toEqual(['dev', 'prod'])
    const removed = edit((doc) => removeHost(doc, 'dev-web-01', 'webservers'))
    expect(groupsOfHost(loadInventory(removed), 'dev-web-01')).toEqual(['dev'])
  })

  it('moves a host with its variables', () => {
    const after = edit((doc) => moveHost(doc, 'prod-web-01', 'prod', 'dev'))
    const groups = groupsOfHost(loadInventory(after), 'prod-web-01')
    expect(groups).toEqual(['dev', 'webservers'])
    expect(loadInventory(after).toJS().all.children.dev.hosts['prod-web-01']).toEqual({
      http_port: 443,
    })
  })

  it('removes a host from everywhere', () => {
    const after = edit((doc) => removeHost(doc, 'dev-web-01'))
    expect(groupsOfHost(loadInventory(after), 'dev-web-01')).toEqual([])
    expect(after).toContain('dev-db-01')
  })

  it('refuses a host that is not there', () => {
    expect(() => edit((doc) => removeHost(doc, 'ghost'))).toThrow(/does not exist/)
    expect(() => edit((doc) => setHostVars(doc, 'ghost', { a: 1 }))).toThrow(/does not exist/)
  })
})

describe('groups', () => {
  it('adds a group below all or below another group', () => {
    expect(
      changes(
        source,
        edit((doc) => addGroup(doc, 'staging')),
      ),
    ).toEqual(['+    staging:'])
    const nested = edit((doc) => addGroup(doc, 'canary', 'prod'))
    expect(nested).toContain('canary:')
    expect(loadInventory(nested).toJS().all.children.prod.children).toHaveProperty('canary')
  })

  it('renames a group in every place it is written', () => {
    const text = `${source}    other:\n      children:\n        webservers:\n`
    const after = edit((doc) => renameGroup(doc, 'webservers', 'web'), text)
    expect(after).not.toContain('webservers')
    expect(after.match(/web:/g)).toHaveLength(2)
  })

  it('refuses bad, existing and missing group names', () => {
    expect(() => edit((doc) => addGroup(doc, 'a-b'))).toThrow(InventoryEditError)
    expect(() => edit((doc) => addGroup(doc, 'dev'))).toThrow(/already exists/)
    expect(() => edit((doc) => addGroup(doc, 'x', 'nope'))).toThrow(/does not exist/)
    expect(() => edit((doc) => renameGroup(doc, 'dev', 'prod'))).toThrow(/already exists/)
    expect(() => edit((doc) => renameGroup(doc, 'all', 'x'))).toThrow(/does not exist/)
  })

  it('removes a group without losing its hosts: they stay where they are also, or go to the group above', () => {
    const after = edit((doc) => removeGroup(doc, 'dev'))
    const doc = loadInventory(after)
    expect(groupsOfHost(doc, 'dev-web-01')).toEqual(['webservers'])
    expect(groupsOfHost(doc, 'dev-db-01')).toEqual(['all'])
    expect(after).not.toContain('    dev:')
  })

  it('keeps the subgroups of a removed group', () => {
    const text = `all:\n  children:\n    outer:\n      children:\n        inner:\n          hosts:\n            h1:\n`
    const after = edit((doc) => removeGroup(doc, 'outer'), text)
    expect(loadInventory(after).toJS().all.children).toHaveProperty('inner')
  })

  it('moves a group below another one, and refuses a loop', () => {
    const after = edit((doc) => moveGroup(doc, 'webservers', 'prod'))
    expect(loadInventory(after).toJS().all.children.prod.children).toHaveProperty('webservers')
    const nested = edit((doc) => addGroup(doc, 'canary', 'prod'))
    expect(() => edit((doc) => moveGroup(doc, 'prod', 'canary'), nested)).toThrow(/below itself/)
    expect(() => edit((doc) => moveGroup(doc, 'prod', 'prod'))).toThrow(InventoryEditError)
  })
})

describe('input', () => {
  it('turns numbers and booleans into numbers and booleans, and leaves the rest as text', () => {
    expect(coerceValue('8080')).toBe(8080)
    expect(coerceValue('true')).toBe(true)
    expect(coerceValue('web01')).toBe('web01')
    expect(coerceValue('[1, 2]')).toBe('[1, 2]')
    expect(coerceValue('')).toBe('')
  })

  it('rejects text that is not a YAML inventory', () => {
    expect(() => loadInventory('all: [')).toThrow(InventoryEditError)
    expect(() => loadInventory('- a\n- b\n')).toThrow(/mapping/)
  })

  it('starts an empty file', () => {
    const doc = loadInventory('')
    addHost(doc, 'h1', undefined)
    expect(serialize(doc)).toContain('h1:')
  })
})
