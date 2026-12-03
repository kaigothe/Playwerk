import { describe, expect, it } from 'vitest'
import { parseModuleDoc, type ModuleDoc } from './docs'
import { suggest, validateParameters } from './validate'

const doc = (name: string, options: Record<string, { aliases?: string[] }>): ModuleDoc =>
  parseModuleDoc(
    JSON.stringify({
      [name]: {
        doc: {
          plugin_name: name,
          options: Object.fromEntries(
            Object.entries(options).map(([key, value]) => [key, { description: [], ...value }]),
          ),
        },
      },
    }),
    name,
  )!

const docs: Record<string, ModuleDoc> = {
  'ansible.builtin.copy': doc('ansible.builtin.copy', {
    src: {},
    dest: {},
    mode: {},
    attributes: { aliases: ['attr'] },
  }),
  copy: doc('copy', { src: {}, dest: {}, mode: {} }),
  'ansible.builtin.set_fact': doc('ansible.builtin.set_fact', { cacheable: {}, key_value: {} }),
  'ansible.builtin.ping': doc('ansible.builtin.ping', {}),
}
const getDoc = (name: string) => Promise.resolve(docs[name] ?? null)

const play = (task: string) => `- hosts: all\n  tasks:\n    - name: t\n${task}`

describe('validateParameters', () => {
  it('reports a parameter the module does not have, at its place, with a suggestion', async () => {
    const result = await validateParameters(
      play(
        '      ansible.builtin.copy:\n        src: a\n        dest: b\n        mod: "0644"\n        bogus_param: 1\n',
      ),
      getDoc,
    )
    expect(result).toEqual([
      {
        line: 7,
        column: 9,
        endLine: 7,
        endColumn: 12,
        severity: 'error',
        message: 'Unknown parameter "mod" for ansible.builtin.copy. Did you mean "mode"?',
        source: 'Playwerk',
        code: 'unknown-parameter',
      },
      expect.objectContaining({
        line: 8,
        message: 'Unknown parameter "bogus_param" for ansible.builtin.copy.',
      }),
    ])
  })

  it('accepts the documented parameters and their aliases', async () => {
    expect(
      await validateParameters(
        play(
          '      ansible.builtin.copy:\n        src: a\n        dest: b\n        mode: "0644"\n        attr: i\n',
        ),
        getDoc,
      ),
    ).toEqual([])
  })

  it('checks a module written with its short name', async () => {
    const result = await validateParameters(
      play('      copy:\n        src: a\n        destt: b\n'),
      getDoc,
    )
    expect(result).toHaveLength(1)
    expect(result[0]!.message).toContain('Did you mean "dest"?')
  })

  it('leaves alone a module it knows nothing about (a collection that is not installed)', async () => {
    expect(
      await validateParameters(
        play('      community.example.thing:\n        whatever: 1\n'),
        getDoc,
      ),
    ).toEqual([])
  })

  it('leaves alone modules that take what they are given', async () => {
    expect(
      await validateParameters(
        play('      ansible.builtin.set_fact:\n        my_variable: 1\n        other: 2\n'),
        getDoc,
      ),
    ).toEqual([])
  })

  it('leaves alone a module whose documentation lists no parameters', async () => {
    expect(
      await validateParameters(play('      ansible.builtin.ping:\n        data: x\n'), getDoc),
    ).toEqual([])
  })

  it('does not look at free-form arguments or at a file that does not parse', async () => {
    expect(
      await validateParameters(play('      ansible.builtin.copy: src=a dest=b\n'), getDoc),
    ).toEqual([])
    expect(await validateParameters('- hosts: all\n  tasks: [unclosed\n', getDoc)).toEqual([])
  })

  it('asks for each module once, however many tasks use it', async () => {
    const asked: string[] = []
    await validateParameters(
      play(
        '      ansible.builtin.copy:\n        a: 1\n    - ansible.builtin.copy:\n        b: 2\n',
      ),
      (name) => {
        asked.push(name)
        return getDoc(name)
      },
    )
    expect(asked).toEqual(['ansible.builtin.copy'])
  })

  it('finds the same mistake in a block and in a handler', async () => {
    const result = await validateParameters(
      `- hosts: all
  tasks:
    - block:
        - ansible.builtin.copy:
            nope: 1
  handlers:
    - ansible.builtin.copy:
        nope: 2
`,
      getDoc,
    )
    expect(result.map((d) => d.line)).toEqual([5, 8])
  })
})

describe('suggest', () => {
  const known = ['src', 'dest', 'mode', 'owner', 'group', 'backup', 'content']
  it.each([
    ['mod', 'mode'],
    ['destt', 'dest'],
    ['Dest', 'dest'],
    ['ownr', 'owner'],
    ['grp', undefined],
    ['completelydifferent', undefined],
    ['sr', 'src'],
  ])('%s → %s', (name, expected) => {
    expect(suggest(name, known)).toBe(expected)
  })

  it('has nothing to suggest from an empty list', () => {
    expect(suggest('x', [])).toBeUndefined()
  })
})
