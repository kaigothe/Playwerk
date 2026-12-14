import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import type { DocOption } from '../modules'
import {
  applyField,
  blockAt,
  displayValue,
  fieldsOf,
  keyFor,
  taskProblems,
  taskValues,
  validateInput,
  TASK_FIELDS,
  PLAY_FIELDS,
  PLAY_SECTIONS,
  playValues,
  isOn,
} from './form'
import { parseBlocks } from './model'

const option = (name: string, over: Partial<DocOption> = {}): DocOption => ({
  name,
  required: false,
  choices: [],
  aliases: [],
  description: [`The ${name}.`],
  suboptions: [],
  ...over,
})

/** The parameters of some typical modules, as `ansible-doc` gives them (shortened). */
const docs: Record<string, DocOption[]> = {
  copy: [
    option('src', { type: 'path' }),
    option('dest', { type: 'path', required: true }),
    option('content', { type: 'str' }),
    option('mode', { type: 'raw' }),
    option('backup', { type: 'bool', default: 'false' }),
    option('force', { type: 'bool', default: 'true' }),
  ],
  template: [
    option('src', { type: 'path', required: true }),
    option('dest', { type: 'path', required: true }),
    option('mode', { type: 'raw' }),
  ],
  apt: [
    option('name', { type: 'list', elements: 'str', aliases: ['package', 'pkg'] }),
    option('state', {
      type: 'str',
      choices: ['absent', 'build-dep', 'latest', 'present', 'fixed'],
    }),
    option('update_cache', { type: 'bool' }),
    option('cache_valid_time', { type: 'int', default: '0' }),
  ],
  service: [
    option('name', { type: 'str', required: true }),
    option('state', { type: 'str', choices: ['reloaded', 'restarted', 'started', 'stopped'] }),
    option('enabled', { type: 'bool' }),
  ],
  user: [
    option('name', { type: 'str', required: true }),
    option('groups', { type: 'list', elements: 'str' }),
    option('uid', { type: 'int' }),
    option('password', { type: 'str' }),
    option('shell', { type: 'path' }),
    option('create_home', { type: 'bool' }),
    option('environment', { type: 'dict' }),
  ],
}

const task = (module: string, params: string) =>
  `- name: Do it\n  ansible.builtin.${module}:\n${params}\n`

describe('the fields of a module', () => {
  it('puts the required parameters first and takes the kinds from the documentation', () => {
    const fields = fieldsOf(docs['copy']!)
    expect(fields.map((field) => field.name)).toEqual([
      'dest',
      'src',
      'content',
      'mode',
      'backup',
      'force',
    ])
    expect(fields.find((field) => field.name === 'dest')).toMatchObject({
      kind: 'path',
      required: true,
    })
    expect(fields.find((field) => field.name === 'backup')).toMatchObject({
      kind: 'bool',
      default: 'false',
    })
    expect(fields.find((field) => field.name === 'mode')?.kind).toBe('raw')
  })

  it('makes a choice of a string parameter with choices, a list of a list, and a number of an int', () => {
    const apt = fieldsOf(docs['apt']!)
    expect(apt.find((field) => field.name === 'state')).toMatchObject({
      kind: 'choice',
      choices: ['absent', 'build-dep', 'latest', 'present', 'fixed'],
    })
    expect(apt.find((field) => field.name === 'name')).toMatchObject({
      kind: 'list',
      elements: 'str',
    })
    expect(apt.find((field) => field.name === 'cache_valid_time')?.kind).toBe('int')
    expect(fieldsOf(docs['user']!).find((field) => field.name === 'environment')?.kind).toBe('dict')
  })

  it('turns the Markdown of the hint into one plain line', () => {
    const [field] = fieldsOf([
      option('x', { description: ['Path to the [file](https://x.y), C(like this) and I(this).'] }),
    ])
    expect(field!.hint).toBe('Path to the file, like this and this.')
  })

  it('knows the keywords every task can have', () => {
    expect(TASK_FIELDS.map((field) => field.name)).toEqual([
      'name',
      'when',
      'loop',
      'become',
      'tags',
      'notify',
      'register',
    ])
  })
})

describe('reading a task', () => {
  it('reads the parameters and the keywords apart', () => {
    const text = `- name: Copy it\n  ansible.builtin.copy:\n    dest: /etc/x\n    backup: true\n  when: ok\n  tags: [a, b]\n`
    const block = parseBlocks(text).blocks[0]!
    expect(taskValues(text, block)).toEqual({
      module: 'ansible.builtin.copy',
      params: { dest: '/etc/x', backup: true },
      freeForm: undefined,
      keywords: { name: 'Copy it', when: 'ok', tags: ['a', 'b'] },
    })
  })

  it('reads a free-form module as one text', () => {
    const text = `- name: Run\n  ansible.builtin.command: ls -l /tmp\n`
    const block = parseBlocks(text).blocks[0]!
    expect(taskValues(text, block)).toMatchObject({ params: {}, freeForm: 'ls -l /tmp' })
  })

  it('finds the key of a parameter under an alias', () => {
    const [name] = fieldsOf([option('name', { aliases: ['pkg'] })])
    expect(keyFor(name!, { pkg: 'nginx' })).toBe('pkg')
    expect(keyFor(name!, {})).toBe('name')
  })

  it('shows values as the text of a field', () => {
    expect(displayValue(true)).toBe('true')
    expect(displayValue(['a', 'b'])).toBe('a\nb')
    expect(displayValue({ A: 'b' })).toBe('{ A: b }')
    expect(displayValue(undefined)).toBe('')
    expect(displayValue(5)).toBe('5')
  })
})

describe('checking a form', () => {
  const copy = fieldsOf(docs['copy']!)
  const apt = fieldsOf(docs['apt']!)
  const field = (fields: ReturnType<typeof fieldsOf>, name: string) =>
    fields.find((entry) => entry.name === name)!

  it('wants the required parameters', () => {
    expect(validateInput(field(copy, 'dest'), '')).toBe('required')
    expect(validateInput(field(copy, 'dest'), '/x')).toBeUndefined()
    expect(taskProblems(copy, { src: 'a' })).toEqual({ dest: 'required' })
  })

  it('checks numbers, choices and mappings, but not what has Jinja in it', () => {
    expect(validateInput(field(apt, 'cache_valid_time'), 'abc')).toBe('number')
    expect(validateInput(field(apt, 'cache_valid_time'), '3600')).toBeUndefined()
    expect(validateInput(field(apt, 'cache_valid_time'), '{{ ttl }}')).toBeUndefined()
    expect(validateInput(field(apt, 'state'), 'installed')).toBe('choice')
    expect(validateInput(field(apt, 'state'), 'latest')).toBeUndefined()
    expect(validateInput(field(fieldsOf(docs['user']!), 'environment'), 'a: 1')).toBeUndefined()
    expect(validateInput(field(fieldsOf(docs['user']!), 'environment'), '[1, 2]')).toBe('dict')
  })
})

describe('writing a field back', () => {
  const user = fieldsOf(docs['user']!)
  const apt = fieldsOf(docs['apt']!)
  const copy = fieldsOf(docs['copy']!)
  const f = (fields: ReturnType<typeof fieldsOf>, name: string) =>
    fields.find((entry) => entry.name === name)!
  const text = task('user', '    name: kai')
  const path = [0]
  const route = (name: string) => ['ansible.builtin.user', name]

  it('writes text, numbers, bools, lists and mappings, and the result is valid YAML', () => {
    let current = text
    for (const [name, raw] of [
      ['uid', '1001'],
      ['create_home', 'true'],
      ['shell', '/bin/zsh'],
      ['groups', 'wheel\ndocker'],
      ['environment', 'LANG: de_DE.UTF-8'],
    ] as const) {
      const result = applyField(current, path, route(name), f(user, name), raw, false)
      if (!result.ok) throw new Error(`${name}: ${result.reason}`)
      current = result.text
    }
    expect(parse(current)).toEqual([
      {
        name: 'Do it',
        'ansible.builtin.user': {
          name: 'kai',
          uid: 1001,
          create_home: true,
          shell: '/bin/zsh',
          groups: ['wheel', 'docker'],
          environment: { LANG: 'de_DE.UTF-8' },
        },
      },
    ])
  })

  it('changes only the line of the value that is changed', () => {
    const before = task('copy', '    dest: /etc/old\n    backup: true')
    const result = applyField(
      before,
      path,
      ['ansible.builtin.copy', 'dest'],
      f(copy, 'dest'),
      '/etc/new',
      true,
    )
    if (!result.ok) throw new Error(result.reason)
    expect(result.text).toBe(before.replace('/etc/old', '/etc/new'))
  })

  it('replaces a list that is written as a block, and keeps what follows it', () => {
    const before = `- name: Install\n  ansible.builtin.apt:\n    name:\n      - git\n      - curl\n    state: present\n`
    const result = applyField(
      before,
      path,
      ['ansible.builtin.apt', 'name'],
      f(apt, 'name'),
      'nginx\nvim',
      true,
    )
    if (!result.ok) throw new Error(result.reason)
    expect(parse(result.text)).toEqual([
      { name: 'Install', 'ansible.builtin.apt': { name: ['nginx', 'vim'], state: 'present' } },
    ])
  })

  it('removes the key when the field is emptied, and does nothing for a field that is not there', () => {
    const before = task('copy', '    dest: /etc/x\n    backup: true')
    const removed = applyField(
      before,
      path,
      ['ansible.builtin.copy', 'backup'],
      f(copy, 'backup'),
      '',
      true,
    )
    if (!removed.ok) throw new Error(removed.reason)
    expect(parse(removed.text)).toEqual([
      { name: 'Do it', 'ansible.builtin.copy': { dest: '/etc/x' } },
    ])
    expect(
      applyField(before, path, ['ansible.builtin.copy', 'force'], f(copy, 'force'), '', false),
    ).toEqual({
      ok: true,
      text: before,
    })
  })

  it('keeps Jinja as text whatever the type is', () => {
    const result = applyField(text, path, route('uid'), f(user, 'uid'), '{{ the_uid }}', false)
    if (!result.ok) throw new Error(result.reason)
    expect(parse(result.text)[0]['ansible.builtin.user'].uid).toBe('{{ the_uid }}')
  })

  it('refuses a number that is none and a choice that does not exist', () => {
    expect(applyField(text, path, route('uid'), f(user, 'uid'), 'abc', false)).toEqual({
      ok: false,
      reason: 'number',
    })
    expect(
      applyField(text, path, ['ansible.builtin.apt', 'state'], f(apt, 'state'), 'installed', false),
    ).toEqual({ ok: false, reason: 'choice' })
  })

  it('adds the first parameter to a module that has none', () => {
    const before = `- name: Ping\n  ansible.builtin.service:\n`
    const result = applyField(
      before,
      path,
      ['ansible.builtin.service', 'name'],
      f(fieldsOf(docs['service']!), 'name'),
      'nginx',
      false,
    )
    if (!result.ok) throw new Error(result.reason)
    expect(parse(result.text)).toEqual([
      { name: 'Ping', 'ansible.builtin.service': { name: 'nginx' } },
    ])
  })

  it('writes the keywords of a task, also a list (tags) and a bool (become)', () => {
    let current = text
    for (const [name, raw] of [
      ['when', "ansible_os_family == 'Debian'"],
      ['become', 'true'],
      ['tags', 'web\nssl'],
      ['register', 'result'],
    ] as const) {
      const field = TASK_FIELDS.find((entry) => entry.name === name)!
      const result = applyField(current, path, [name], field, raw, false)
      if (!result.ok) throw new Error(`${name}: ${result.reason}`)
      current = result.text
    }
    expect(parse(current)[0]).toMatchObject({
      when: "ansible_os_family == 'Debian'",
      become: true,
      tags: ['web', 'ssl'],
      register: 'result',
    })
  })

  it('finds a block by its path', () => {
    const play = `- hosts: all\n  tasks:\n    - name: A\n      ansible.builtin.ping:\n`
    expect(blockAt(play, [0, 'tasks', 0])).toMatchObject({ name: 'A', type: 'task' })
    expect(blockAt(play, [0, 'tasks', 5])).toBeUndefined()
  })
})

describe('the form of a play (M8-09)', () => {
  const playbook = `# The web servers
- name: Web
  hosts: web  # who
  become: true
  # how long the play waits
  serial: 2
  custom_key: x
  vars:
    a: 1
  tasks:
    - name: One
      ansible.builtin.ping:
  roles:
    - nginx
`
  const play = () => parseBlocks(playbook).blocks[0]!
  const field = (name: string) => PLAY_FIELDS.find((entry) => entry.name === name)!

  it('reads every field of the list, puts unknown keys under "others" and leaves the sections out', () => {
    const values = playValues(playbook, play())!
    expect(values.known).toEqual({
      name: 'Web',
      hosts: 'web',
      become: true,
      serial: 2,
      vars: { a: 1 },
    })
    expect(values.others).toEqual({ custom_key: 'x' })
    for (const section of PLAY_SECTIONS) {
      expect(values.known).not.toHaveProperty(section)
      expect(values.others).not.toHaveProperty(section)
    }
    expect(
      playValues(playbook, parseBlocks(playbook).blocks[0]!.sections[0]!.blocks[0]!),
    ).toBeUndefined()
  })

  it('lists each key of the form once, with a known kind', () => {
    const names = PLAY_FIELDS.map((entry) => entry.name)
    expect(new Set(names).size).toBe(names.length)
    for (const wanted of ['name', 'hosts', 'become', 'become_user', 'gather_facts', 'tags', 'vars'])
      expect(names).toContain(wanted)
    for (const section of PLAY_SECTIONS) expect(names).not.toContain(section)
  })

  it('sets, changes and clears a key; only that key changes, comments and order stay', () => {
    const path = play().path
    const set = applyField(playbook, path, ['become_user'], field('become_user'), 'root', false)
    expect(set.ok && set.text).toContain('become_user: root')
    const text1 = set.ok ? set.text : ''
    expect(text1.replace('  become_user: root\n', '')).toBe(playbook)

    const changed = applyField(text1, path, ['hosts'], field('hosts'), 'db', true)
    expect(changed.ok && changed.text).toContain('hosts: db  # who')

    const cleared = applyField(text1, path, ['become_user'], field('become_user'), '', true)
    expect(cleared.ok && cleared.text).toBe(playbook)
    expect(cleared.ok && cleared.text).toContain('# how long the play waits')
  })

  it('writes a number for a whole number and text otherwise (serial), a boolean for a switch', () => {
    const path = play().path
    const asNumber = applyField(playbook, path, ['serial'], field('serial'), '3', true)
    expect(asNumber.ok && parse(asNumber.text)[0].serial).toBe(3)
    const percent = applyField(playbook, path, ['serial'], field('serial'), '30%', true)
    expect(percent.ok && parse(percent.text)[0].serial).toBe('30%')
    const off = applyField(playbook, path, ['become'], field('become'), 'false', true)
    expect(off.ok && parse(off.text)[0].become).toBe(false)
  })

  it('never writes a default by itself, and accepts Jinja and free values', () => {
    const path = play().path
    // An empty field with a default (gather_facts: true) writes nothing.
    const nothing = applyField(playbook, path, ['gather_facts'], field('gather_facts'), '', false)
    expect(nothing.ok && nothing.text).toBe(playbook)
    expect(field('gather_facts').default).toBe('true')
    const jinja = applyField(playbook, path, ['hosts'], field('hosts'), '{{ target }}', true)
    expect(jinja.ok && parse(jinja.text)[0].hosts).toBe('{{ target }}')
    expect(validateInput(field('port'), '{{ ssh_port }}')).toBeUndefined()
    expect(validateInput(field('become_method'), 'pbrun')).toBeUndefined()
    expect(validateInput(field('strategy'), 'mitogen')).toBe('choice')
    expect(validateInput(field('port'), 'abc')).toBe('number')
  })

  it('counts true and Jinja as on, the rest as off', () => {
    expect(isOn(true)).toBe(true)
    expect(isOn('{{ use_sudo }}')).toBe(true)
    expect(isOn(false)).toBe(false)
    expect(isOn(undefined)).toBe(false)
  })
})
