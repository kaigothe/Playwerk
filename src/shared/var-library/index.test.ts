import { describe, expect, it } from 'vitest'
import {
  hostsOfScope,
  readArgumentSpecs,
  readVariablesFile,
  writeArgumentSpecMeta,
  writeVariableMeta,
} from './index'

describe('docs/variables.yml', () => {
  const text = `# Variables of this project.
variables:
  # the web port
  http_port:
    description: Port the web server listens on.
    type: int
    example: 8080
  other:
    description: Something.
`

  it('reads description, type and example', () => {
    const result = readVariablesFile(text)
    expect(result.ok && result.value.get('http_port')).toEqual({
      description: 'Port the web server listens on.',
      type: 'int',
      example: '8080',
    })
  })

  it('writes one entry and keeps the comments and the other entries', () => {
    const out = writeVariableMeta(text, 'http_port', {
      description: 'New text.',
      type: 'int',
      example: '9090',
    })
    expect(out).toContain('# Variables of this project.')
    expect(out).toContain('# the web port')
    expect(out).toContain('description: New text.')
    expect(out).toContain('example: 9090')
    expect(out).toContain('description: Something.')
    const back = readVariablesFile(out)
    expect(back.ok && back.value.get('http_port')?.example).toBe('9090')
  })

  it('changes nothing but the entry when the text is the same', () => {
    const out = writeVariableMeta(text, 'other', { description: 'Something.' })
    expect(out).toBe(text)
  })

  it('creates the file structure and removes an empty type or example', () => {
    const created = writeVariableMeta('', 'new_var', { description: 'Hello', type: 'str' })
    expect(created).toContain('variables:')
    const result = readVariablesFile(created)
    expect(result.ok && result.value.get('new_var')).toEqual({ description: 'Hello', type: 'str' })
    const cleared = writeVariableMeta(created, 'new_var', { description: 'Hello', type: '' })
    expect(cleared).not.toContain('type:')
  })

  it('writes a name that looks like a prototype member as an ordinary key', () => {
    const out = writeVariableMeta('', '__proto__', { description: 'x' })
    const result = readVariablesFile(out)
    expect(result.ok && result.value.get('__proto__')?.description).toBe('x')
  })

  it('refuses text that is not YAML or the wrong shape, and a very long description', () => {
    expect(() => writeVariableMeta('a: [', 'x', { description: 'd' })).toThrow()
    expect(() => writeVariableMeta('- a\n- b\n', 'x', { description: 'd' })).toThrow()
    expect(() => writeVariableMeta('', 'x', { description: 'd'.repeat(5000) })).toThrow()
    expect(readVariablesFile('a: [').ok).toBe(false)
  })
})

describe('argument_specs.yml', () => {
  const text = `---
argument_specs:
  main:
    short_description: Writes a config.   # keep me
    options:
      http_port:
        type: int
        default: 80
        description: Port the web server listens on.
      names:
        type: list
        description:
          - First.
          - Second.
`

  it('reads options with type, default and list descriptions', () => {
    const result = readArgumentSpecs(text)
    expect(result.ok && result.value.get('http_port')).toMatchObject({
      description: 'Port the web server listens on.',
      type: 'int',
      default: '80',
      entryPoint: 'main',
      required: false,
    })
    expect(result.ok && result.value.get('names')?.description).toBe('First.\nSecond.')
  })

  it('writes a description and keeps comments, type and default', () => {
    const out = writeArgumentSpecMeta(text, 'main', 'http_port', { description: 'Changed.' })
    expect(out).toContain('# keep me')
    expect(out).toContain('description: Changed.')
    expect(out).toContain('default: 80')
    expect(out).toContain('type: int')
  })

  it('adds an option that argument_specs does not know yet', () => {
    const out = writeArgumentSpecMeta(text, 'main', 'extra', {
      description: 'New one',
      type: 'str',
    })
    const result = readArgumentSpecs(out)
    expect(result.ok && result.value.get('extra')).toMatchObject({
      description: 'New one',
      type: 'str',
    })
  })

  it('refuses an unknown entry point', () => {
    expect(() => writeArgumentSpecMeta(text, 'nope', 'x', { description: 'd' })).toThrow()
  })
})

describe('hostsOfScope', () => {
  const inventory = {
    groups: {
      all: { children: ['web'], hosts: [] },
      web: { children: ['eu'], hosts: ['w1'] },
      eu: { children: [], hosts: ['w2'] },
    },
    hosts: { w1: {}, w2: {}, db: {} },
  }
  it('follows children and knows all and host scopes', () => {
    expect(hostsOfScope({ kind: 'group', name: 'web' }, inventory)).toEqual(['w1', 'w2'])
    expect(hostsOfScope({ kind: 'all' }, inventory)).toEqual(['db', 'w1', 'w2'])
    expect(hostsOfScope({ kind: 'host', name: 'db' }, inventory)).toEqual(['db'])
    expect(hostsOfScope({ kind: 'host', name: 'gone' }, inventory)).toEqual([])
    expect(hostsOfScope({ kind: 'role', name: 'r' }, inventory)).toBeUndefined()
  })
})
