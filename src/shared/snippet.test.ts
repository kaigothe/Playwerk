import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  checkBody,
  dedentLines,
  fillSnippet,
  parseSnippetFile,
  placeholdersOf,
  serializeSnippet,
  slugOf,
} from './snippet'

const body = `- name: Install \${1:nginx}
  ansible.builtin.apt:
    name: \${1:nginx}
    state: \${2:present}
- name: Open port \${3}
  ansible.posix.firewalld:
    port: $3/tcp
    state: enabled
`

describe('placeholders', () => {
  it('lists each placeholder once, in the order of its number, with its default', () => {
    expect(placeholdersOf(body)).toEqual([
      { index: 1, default: 'nginx' },
      { index: 2, default: 'present' },
      { index: 3, default: '' },
    ])
  })

  it('does not take names, $0 or an escaped $ for placeholders', () => {
    expect(placeholdersOf('- shell: echo $HOME ${USER} \\$1 $0')).toEqual([])
  })

  it('takes the default from the first place that has one', () => {
    expect(placeholdersOf('a: $1\nb: ${1:x}')).toEqual([{ index: 1, default: 'x' }])
  })
})

describe('filling in', () => {
  it('replaces every place of a placeholder with the value, or with the default', () => {
    const filled = fillSnippet(body, { 1: 'caddy', 3: '8080' })
    expect(filled).toContain('- name: Install caddy')
    expect(filled).toContain('name: caddy')
    expect(filled).toContain('state: present')
    expect(filled).toContain('port: 8080/tcp')
    expect(filled).not.toContain('$')
  })

  it('takes the defaults without values and nothing for a placeholder with no default', () => {
    expect(fillSnippet('- debug:\n    msg: ${1:hi} $2.')).toBe('- debug:\n    msg: hi .')
  })

  it('turns an escaped dollar sign into a dollar sign and leaves shell variables alone', () => {
    expect(fillSnippet('- shell: echo \\$1 $HOME ${USER}')).toBe('- shell: echo $1 $HOME ${USER}')
  })

  it('gives valid YAML for a filled body', () => {
    expect(parse(fillSnippet(body, { 1: 'caddy', 3: '8080' }))).toHaveLength(2)
  })
})

describe('checking a body', () => {
  it('wants a list of tasks that is valid YAML once it is filled in', () => {
    expect(checkBody(body)).toBeUndefined()
    expect(checkBody('')).toBe('empty')
    expect(checkBody('- a: [')).toBe('yaml')
    expect(checkBody('key: value')).toBe('not-a-list')
  })
})

describe('the file', () => {
  it('writes and reads a snippet, the body as a block of text', () => {
    const text = serializeSnippet({ name: 'Web server', description: 'nginx and a port', body })
    expect(text).toContain('body: |')
    expect(parseSnippetFile(text)).toEqual({
      ok: true,
      name: 'Web server',
      description: 'nginx and a port',
      body,
    })
  })

  it('reports what is wrong with a file', () => {
    expect(parseSnippetFile('- list')).toMatchObject({ ok: false })
    expect(parseSnippetFile('name: x')).toEqual({ ok: false, message: 'body is missing' })
    expect(parseSnippetFile('body: "- a: 1"')).toMatchObject({ ok: false })
    expect(parseSnippetFile('name: x\nbody: "key: v"')).toEqual({
      ok: false,
      message: 'body: not-a-list',
    })
    expect(parseSnippetFile('name: [')).toMatchObject({ ok: false })
  })

  it('makes a file name from the name', () => {
    expect(slugOf('Nginx installieren!')).toBe('nginx-installieren')
    expect(slugOf('Größe & Übung')).toBe('gro-e-ubung')
    expect(slugOf('???')).toBe('snippet')
  })
})

describe('lines as a snippet', () => {
  it('moves what was taken out of a file to column 0 and keeps the relative indent', () => {
    expect(dedentLines(['    - name: A', '      ansible.builtin.ping:', '', '    - name: B'])).toBe(
      '- name: A\n  ansible.builtin.ping:\n\n- name: B',
    )
    expect(dedentLines([])).toBe('')
  })
})
