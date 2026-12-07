import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { flatBlocks, parseBlocks } from '../../src/shared/blocks/model'
import {
  deleteBlock,
  insertBlock,
  moveBlock,
  removeKey,
  setValue,
  wrapInBlock,
} from '../../src/shared/blocks/operations'
import { execFileAsync, hasCommand, isCI } from './helpers'

const available = await hasCommand('ansible-playbook')

const playbook = `---
# A small playbook for the syntax check.
- name: Demo
  hosts: all
  gather_facts: false
  vars:
    greeting: hello

  tasks:
    # First
    - name: Say hello
      ansible.builtin.debug:
        msg: "{{ greeting }}"
      notify: Tidy

    - name: Careful
      block:
        - name: Inside
          ansible.builtin.debug:
            msg: inside
      rescue:
        - name: Recover
          ansible.builtin.debug:
            msg: recovered

    - name: Last
      ansible.builtin.ping:

  handlers:
    - name: Tidy
      ansible.builtin.debug:
        msg: tidy
`

const task = '- name: Added\n  ansible.builtin.debug:\n    msg: added'

/** `ansible-playbook --syntax-check` on a text; the text is written to a file first. */
async function syntaxOk(text: string): Promise<string | undefined> {
  const dir = await mkdtemp(join(tmpdir(), 'playwerk-blocks-'))
  const file = join(dir, 'site.yml')
  await writeFile(file, text)
  try {
    await execFileAsync('ansible-playbook', ['-i', 'localhost,', '--syntax-check', file], {
      cwd: dir,
    })
    return undefined
  } catch (error) {
    return (
      String((error as { stderr?: string; stdout?: string }).stderr ?? error) +
      String((error as { stdout?: string }).stdout ?? '')
    )
  }
}

const ok = (result: { ok: true; text: string } | { ok: false; reason: string }): string => {
  if (!result.ok) throw new Error(result.reason)
  return result.text
}

describe.skipIf(!available && !isCI)('block operations and ansible-playbook --syntax-check', () => {
  it('the playbook itself passes', async () => {
    expect(await syntaxOk(playbook)).toBeUndefined()
  }, 60_000)

  it('passes after every kind of operation, one after the other', async () => {
    let text = playbook
    /** The path of a block by its name in the text as it is now. */
    const at = (name: string) =>
      flatBlocks(parseBlocks(text).blocks).find((block) => block.name === name)!.path
    const snippet = (name: string) => `- name: ${name}\n  ansible.builtin.debug:\n    msg: ${name}`
    const steps: Array<[string, () => string]> = [
      [
        'insert in the middle',
        () => ok(insertBlock(text, { parent: [0], section: 'tasks', index: 1 }, snippet('One'))),
      ],
      [
        'insert into the rescue list',
        () =>
          ok(
            insertBlock(
              text,
              { parent: at('Careful'), section: 'rescue', index: 0 },
              snippet('Two'),
            ),
          ),
      ],
      [
        'insert a play',
        () =>
          ok(
            insertBlock(
              text,
              { index: 1 },
              '- name: Second play\n  hosts: all\n  gather_facts: false\n  tasks:\n    - name: Ping\n      ansible.builtin.ping:',
            ),
          ),
      ],
      [
        'move into the block',
        () => ok(moveBlock(text, at('One'), { parent: at('Careful'), section: 'block', index: 0 })),
      ],
      [
        'move out of the block',
        () => ok(moveBlock(text, at('Inside'), { parent: [0], section: 'tasks', index: 0 })),
      ],
      [
        'move a handler to the tasks',
        () => ok(moveBlock(text, at('Tidy'), { parent: [0], section: 'tasks', index: 1 })),
      ],
      ['wrap two tasks', () => ok(wrapInBlock(text, [at('Inside'), at('Tidy')], 'Wrapped'))],
      [
        'change a name',
        () => ok(setValue(text, at('Say hello'), ['name'], 'Renamed: with a colon')),
      ],
      [
        'change a parameter',
        () =>
          ok(
            setValue(
              text,
              at('Renamed: with a colon'),
              ['ansible.builtin.debug', 'msg'],
              'new message',
            ),
          ),
      ],
      [
        'add a keyword',
        () => ok(setValue(text, at('Renamed: with a colon'), ['ignore_errors'], true)),
      ],
      [
        'remove a keyword',
        () => ok(removeKey(text, at('Renamed: with a colon'), ['ignore_errors'])),
      ],
      ['delete a block', () => ok(deleteBlock(text, at('Last')))],
    ]
    for (const [name, step] of steps) {
      text = step()
      expect(parseBlocks(text).error, name).toBeUndefined()
      expect(await syntaxOk(text), `${name}\n${text}`).toBeUndefined()
    }
  }, 300_000)
})
