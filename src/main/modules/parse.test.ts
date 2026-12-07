import { describe, expect, it } from 'vitest'
import { markupToMarkdown } from '../lsp/markup'
import { collectionOf, parseDetails, parseList, searchText } from './parse'

const detailsJson = JSON.stringify({
  'ansible.builtin.copy': {
    doc: {
      collection: 'ansible.builtin',
      short_description: 'Copy files to remote locations',
      description: ['The M(ansible.builtin.copy) module copies a file. See O(dest) and C(mode).'],
      author: ['Ansible Core Team', 'Michael DeHaan'],
      version_added: 'historical',
      notes: ['Does not copy a folder tree.'],
      options: {
        dest: {
          description: ['Remote absolute path.'],
          required: true,
          type: 'path',
        },
        mode: { description: 'Permissions.', type: 'raw', aliases: ['perm'] },
        backup: { type: 'bool', default: false, description: ['Make a backup.'] },
        force: { type: 'bool', default: true, choices: [true, false] },
        owner: {
          type: 'dict',
          suboptions: { name: { type: 'str', required: true, description: ['The name.'] } },
        },
        state: { type: 'str', choices: { present: 'make it there', absent: 'remove' } },
      },
    },
    examples: '\n- name: Copy\n  ansible.builtin.copy:\n    src: a\n    dest: /tmp/a\n',
    return: {
      dest: { description: 'Destination.', returned: 'success', type: 'str', sample: '/tmp/a' },
    },
  },
})

describe('parseList', () => {
  it('reads the names and short descriptions, after warnings printed before the JSON', () => {
    const out = `[WARNING]: something {odd}\n{"ansible.builtin.apt": "Manages apt-packages", "x.y.z": null}`
    expect(parseList(out)).toEqual({ 'ansible.builtin.apt': 'Manages apt-packages', 'x.y.z': '' })
  })

  it('gives nothing for output that is no JSON object', () => {
    expect(parseList('')).toBeUndefined()
    expect(parseList('[WARNING]: nothing')).toBeUndefined()
    expect(parseList('{"broken": ')).toBeUndefined()
    expect(parseList('[1, 2]')).toBeUndefined()
  })
})

describe('collectionOf', () => {
  it('takes the collection from a full name, and ansible.builtin for a short one', () => {
    expect(collectionOf('community.general.apk')).toBe('community.general')
    expect(collectionOf('ansible.builtin.copy')).toBe('ansible.builtin')
    expect(collectionOf('copy')).toBe('ansible.builtin')
    expect(collectionOf('amazon.aws.ec2_instance')).toBe('amazon.aws')
  })
})

describe('parseDetails', () => {
  const detail = parseDetails(detailsJson, 'module').get('ansible.builtin.copy')!

  it('reads the facts of a module, with the markup of the documentation turned into Markdown', () => {
    expect(detail).toMatchObject({
      name: 'ansible.builtin.copy',
      type: 'module',
      collection: 'ansible.builtin',
      shortDescription: 'Copy files to remote locations',
      authors: ['Ansible Core Team', 'Michael DeHaan'],
      versionAdded: 'historical',
      notes: [markupToMarkdown('Does not copy a folder tree.')],
    })
    expect(detail.description[0]).toContain('`dest`')
    expect(detail.description[0]).not.toContain('O(')
    expect(detail.examples.startsWith('- name: Copy')).toBe(true)
  })

  it('reads the parameters: type, required, default, choices, aliases and the ones below', () => {
    const option = (name: string) => detail.options.find((o) => o.name === name)!
    expect(option('dest')).toMatchObject({
      required: true,
      type: 'path',
      description: [markupToMarkdown('Remote absolute path.')],
    })
    expect(option('mode')).toMatchObject({
      aliases: ['perm'],
      description: [markupToMarkdown('Permissions.')],
    })
    expect(option('backup').default).toBe('false')
    expect(option('force').choices).toEqual(['true', 'false'])
    expect(option('state').choices).toEqual(['present', 'absent'])
    expect(option('owner').suboptions[0]).toMatchObject({ name: 'name', required: true })
  })

  it('reads what a module returns', () => {
    expect(detail.returns).toEqual([
      {
        name: 'dest',
        description: [markupToMarkdown('Destination.')],
        returned: 'success',
        type: 'str',
        sample: '/tmp/a',
        contains: [],
      },
    ])
  })

  it('gives nothing for entries without a doc, and for broken output', () => {
    expect(parseDetails('{"a": {"examples": "x"}}', 'module').size).toBe(0)
    expect(parseDetails('no json', 'module').size).toBe(0)
  })

  it('makes the text for the search from the description and the names of the parameters', () => {
    const text = searchText(detail)
    expect(text).toContain('copies a file')
    for (const word of ['dest', 'mode', 'perm', 'backup']) expect(text).toContain(word)
  })
})
