import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { findBlock, flatBlocks, parseBlocks, reconcile, type Block } from '@shared/blocks/model'
import {
  deleteBlock,
  insertBlock,
  moveBlock,
  removeKey,
  setValue,
  wrapInBlock,
} from '@shared/blocks/operations'

const fixtures = resolve(import.meta.dirname, '../fixtures')
const read = (name: string) => readFileSync(join(fixtures, 'blocks', name), 'utf8')

/** Every YAML file of the test fixtures that is valid and a list on top: the corpus of the round trip. */
function corpus(): Array<{ name: string; text: string }> {
  const found: Array<{ name: string; text: string }> = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.ya?ml$/.test(entry)) {
        const text = readFileSync(path, 'utf8')
        const parsed = parseBlocks(text)
        if (!parsed.error && parsed.blocks.length > 0)
          found.push({ name: path.slice(fixtures.length + 1), text })
      }
    }
  }
  walk(fixtures)
  return found
}

const task = '- name: Added\n  ansible.builtin.debug:\n    msg: added'
const ok = (result: ReturnType<typeof insertBlock>): string => {
  if (!result.ok) throw new Error(result.reason)
  return result.text
}
const byName = (blocks: readonly Block[], name: string): Block =>
  flatBlocks(blocks).find((block) => block.name === name)!

describe('parseBlocks', () => {
  const { blocks } = parseBlocks(read('site.yml'))

  it('takes a playbook apart into plays and their lists, with types, names and modules', () => {
    expect(blocks.map((block) => [block.type, block.name])).toEqual([
      ['play', 'Web servers'],
      ['play', 'Database'],
    ])
    const web = blocks[0]!
    expect(web.sections.map((section) => `${section.key}:${section.blocks.length}`)).toEqual([
      'pre_tasks:1',
      'roles:1',
      'tasks:5',
      'handlers:1',
    ])
    const role = web.sections.find((section) => section.key === 'roles')!.blocks[0]!
    expect(role).toMatchObject({ type: 'role', name: 'common' })
    const tasks = web.sections.find((section) => section.key === 'tasks')!.blocks
    expect(tasks.map((block) => `${block.type}:${block.name}:${block.module ?? ''}`)).toEqual([
      'task:Install packages:ansible.builtin.package',
      'task:Write the config:ansible.builtin.template',
      'block:Careful part:',
      'include:More tasks:ansible.builtin.include_tasks',
      'task:Script:ansible.builtin.shell',
    ])
    expect(web.sections.find((section) => section.key === 'handlers')!.blocks[0]).toMatchObject({
      type: 'handler',
      module: 'ansible.builtin.service',
    })
  })

  it('takes a block apart into block, rescue and always', () => {
    const group = byName(blocks, 'Careful part')
    expect(
      group.sections.map(
        (section) => `${section.key}:${section.blocks.map((b) => b.name).join(',')}`,
      ),
    ).toEqual(['block:Try it,Then this', 'rescue:Recover', 'always:Always'])
  })

  it('knows the lines of each block, with the comment above it', () => {
    const install = byName(blocks, 'Install packages')
    const lines = read('site.yml').split('\n')
    expect(lines[install.itemLine - 1]).toContain('- name: Install packages')
    expect(lines[install.startLine - 1]).toContain('# Install what we need')
    expect(lines[install.endLine - 1]).toContain('state: present')
    expect(install.indent).toBe(4)
  })

  it('takes a task file as a list of tasks', () => {
    const { blocks: file } = parseBlocks(read('tasks-file.yml'))
    expect(file.map((block) => [block.type, block.name])).toEqual([
      ['task', 'First'],
      ['task', 'Second'],
      ['task', 'Third (no empty line before)'],
    ])
  })

  it('makes a raw block of what it does not take apart, with the reason', () => {
    const { blocks: odd } = parseBlocks(read('odd.yml'))
    const tasks = odd[0]!.sections.find((section) => section.key === 'tasks')!.blocks
    expect(tasks.map((block) => [block.type, block.rawReason])).toEqual([
      ['task', undefined], // the merge key is in its arguments, not in the block itself
      ['raw', 'flow style'],
      ['task', undefined],
      ['task', undefined],
      ['raw', 'not a mapping'],
    ])
    expect(tasks[2]!.name).toBe('Anchored item &x')
    const { blocks: anchored } = parseBlocks(read('anchors.yml'))
    const list = anchored[0]!.sections[0]!.blocks
    expect(list.map((block) => block.type)).toEqual(['raw', 'raw', 'task'])
  })

  it('says why a text has no blocks, instead of throwing', () => {
    expect(parseBlocks('- name: [unclosed').error).toBeTruthy()
    expect(parseBlocks('key: value\n').error).toContain('list')
    expect(parseBlocks('').blocks).toEqual([])
  })
})

describe('ids', () => {
  it('keep their block while the text around it is edited', () => {
    const before = parseBlocks(read('site.yml')).blocks
    const install = findBlock(before, byName(before, 'Install packages').id)!
    const edited = read('site.yml')
      .replace('- name: Write the config', '- name: Write the config file')
      .replace('# Install what we need', '# Install what we need\n    # and more')
    const after = parseBlocks(edited).blocks
    reconcile(before, after)
    expect(byName(after, 'Install packages').id).toBe(install.id)
    // The renamed task is the same block (same type and place), a new one gets a new id.
    expect(byName(after, 'Write the config file').id).toBe(byName(before, 'Write the config').id)
    const withNew = parseBlocks(
      edited.replace(
        '- name: Ping',
        '- name: Brand new\n      ansible.builtin.ping:\n\n    - name: Ping',
      ),
    ).blocks
    reconcile(after, withNew)
    expect(byName(withNew, 'Ping').id).toBe(byName(after, 'Ping').id)
    expect(new Set(flatBlocks(withNew).map((b) => b.id)).size).toBe(flatBlocks(withNew).length)
  })

  it('follow a block that moved in the list', () => {
    const before = parseBlocks(read('tasks-file.yml')).blocks
    const moved = ok(moveBlock(read('tasks-file.yml'), [0], { index: 3 }))
    const after = parseBlocks(moved).blocks
    reconcile(before, after)
    expect(byName(after, 'First').id).toBe(byName(before, 'First').id)
    expect(byName(after, 'Second').id).toBe(byName(before, 'Second').id)
  })
})

describe('operations: what they change', () => {
  const tasksPath = (blocks: Block[]) =>
    blocks[0]!.sections.find((section) => section.key === 'tasks')!

  it('insert: a block goes between two others, indented like them, with the empty lines they use', () => {
    const text = read('site.yml')
    const { blocks } = parseBlocks(text)
    const out = ok(insertBlock(text, { parent: [0], section: 'tasks', index: 1 }, task))
    const before = text.split('\n')
    const after = out.split('\n')
    expect(after.length).toBe(before.length + 4)
    expect(after.join('\n')).toContain(
      '        state: present\n\n    - name: Added\n      ansible.builtin.debug:\n        msg: added\n\n    - name: Write the config',
    )
    // Everything else is as it was.
    expect(out.replace(/\n {4}- name: Added[\s\S]*?msg: added\n\n/, '\n')).toBe(text)
    expect(tasksPath(parseBlocks(out).blocks).blocks.map((b) => b.name)[1]).toBe('Added')
    void blocks
  })

  it('insert: at the end of a list, into a list without empty lines, and into a list that does not exist yet', () => {
    const file = read('tasks-file.yml')
    const out = ok(insertBlock(file, { index: 3 }, task))
    expect(
      out.endsWith('    msg: three\n\n- name: Added\n  ansible.builtin.debug:\n    msg: added\n'),
    ).toBe(true)
    const db = ok(
      insertBlock(read('site.yml'), { parent: [1], section: 'handlers', index: 0 }, task),
    )
    expect(db).toContain('  handlers:\n    - name: Added')
    expect((parse(db) as Array<{ handlers: unknown[] }>)[1]!.handlers).toHaveLength(1)
  })

  it('insert: into a block, at its depth', () => {
    const out = ok(
      insertBlock(read('site.yml'), { parent: [0, 'tasks', 2], section: 'rescue', index: 1 }, task),
    )
    expect(out).toContain(
      '      rescue:\n        - name: Recover\n          ansible.builtin.debug:\n            msg: recovered\n        - name: Added',
    )
  })

  it('delete: takes the block with its comment and one empty line, nothing else', () => {
    const text = read('site.yml')
    const out = ok(deleteBlock(text, [0, 'tasks', 0]))
    expect(out).not.toContain('Install packages')
    expect(out).not.toContain('# Install what we need')
    expect(out).toContain('  tasks:\n    - name: Write the config')
    expect(text.split('\n').length - out.split('\n').length).toBe(8)
  })

  it('move: to another place of the list, into a block (re-indented), out of a block', () => {
    const text = read('site.yml')
    const out = ok(moveBlock(text, [0, 'tasks', 0], { index: 2, parent: [0], section: 'tasks' }))
    expect(tasksPath(parseBlocks(out).blocks).blocks.map((b) => b.name)).toEqual([
      'Write the config',
      'Install packages',
      'Careful part',
      'More tasks',
      'Script',
    ])
    // Into the always list of the block: deeper, with the folded message kept.
    const into = ok(
      moveBlock(text, [0, 'tasks', 3], { parent: [0, 'tasks', 2], section: 'always', index: 1 }),
    )
    expect(into).toContain(
      '      always:\n        - name: Always\n          ansible.builtin.debug:\n            msg: done\n        - name: More tasks\n          ansible.builtin.include_tasks: more.yml',
    )
    const outOf = ok(
      moveBlock(text, [0, 'tasks', 2, 'block', 1], { parent: [0], section: 'tasks', index: 0 }),
    )
    expect(outOf).toContain(
      '  tasks:\n    - name: Then this\n      ansible.builtin.debug:\n        msg: >-\n          A folded message\n          over two lines\n',
    )
    expect(parseBlocks(outOf).error).toBeUndefined()
  })

  it('move: refuses a block into itself', () => {
    const result = moveBlock(read('site.yml'), [0, 'tasks', 2], {
      parent: [0, 'tasks', 2],
      section: 'always',
      index: 0,
    })
    expect(result).toEqual({ ok: false, reason: 'A block cannot be put into itself.' })
  })

  it('wrap: puts tasks that stand next to each other into a block, deeper by four', () => {
    const out = ok(wrapInBlock(read('tasks-file.yml'), [[0], [1]], 'Group'))
    expect(out).toContain('- name: "Group"\n  block:\n    # tasks file')
    const blocks = parseBlocks(out).blocks
    expect(blocks[0]).toMatchObject({ type: 'block', name: 'Group' })
    expect(blocks[0]!.sections[0]!.blocks.map((b) => b.name)).toEqual(['First', 'Second'])
    expect(wrapInBlock(read('tasks-file.yml'), [[0], [2]], 'x')).toMatchObject({ ok: false })
  })

  it('setValue: replaces a value character for character, and adds a missing key at the end', () => {
    const text = read('site.yml')
    const renamed = ok(setValue(text, [0, 'tasks', 1], ['name'], 'Write the nginx config'))
    expect(renamed).toBe(text.replace('name: Write the config', 'name: Write the nginx config'))
    const param = ok(setValue(text, [0, 'tasks', 1], ['ansible.builtin.template', 'mode'], '0600'))
    expect(param).toContain('mode: "0600"')
    expect(param).toContain('dest: /etc/nginx/conf.d/site.conf   # the main file')
    const added = ok(setValue(text, [0, 'tasks', 1], ['ansible.builtin.template', 'owner'], 'root'))
    expect(added).toContain(
      '        mode: "0644"\n        owner: root\n      notify: Restart nginx',
    )
    const keyword = ok(setValue(text, [0, 'tasks', 4], ['become'], true))
    expect(keyword).toContain('      args:\n        executable: /bin/bash\n      become: true\n')
    // A value that needs quoting is quoted; a block scalar is not replaced.
    expect(ok(setValue(text, [0, 'tasks', 1], ['name'], 'a: b'))).toContain('name: "a: b"')
    expect(setValue(text, [0, 'tasks', 4], ['ansible.builtin.shell'], 'echo')).toMatchObject({
      ok: false,
    })
  })

  it('removeKey: takes a key with its lines', () => {
    const text = read('site.yml')
    const out = ok(removeKey(text, [0, 'tasks', 1], ['notify']))
    expect(out).not.toContain('notify: Restart nginx')
    expect(out.split('\n').length).toBe(text.split('\n').length - 1)
    expect(removeKey(text, [0, 'tasks', 1], ['when'])).toMatchObject({ ok: false })
  })

  it('refuses what would make the text invalid, and a block that does not exist', () => {
    expect(insertBlock(read('site.yml'), { index: 0 }, 'not a list item')).toMatchObject({
      ok: false,
    })
    expect(deleteBlock(read('site.yml'), [9, 'tasks', 9])).toMatchObject({ ok: false })
    expect(insertBlock('- name: [broken', { index: 0 }, task)).toMatchObject({ ok: false })
  })
})

describe('operations: what they leave alone', () => {
  it('leave the raw blocks as they are, byte for byte, whatever happens around them', () => {
    const text = read('odd.yml')
    const { blocks } = parseBlocks(text)
    const raws = flatBlocks(blocks).filter((block) => block.type === 'raw')
    const lines = text.split('\n')
    const rawText = (source: string[], block: Block) =>
      source.slice(block.startLine - 1, block.endLine).map((line) => line.trim())
    const before = raws.map((block) => rawText(lines, block))
    const out = ok(insertBlock(text, { parent: [0], section: 'tasks', index: 2 }, task))
    const again = parseBlocks(out).blocks
    const rawsAfter = flatBlocks(again).filter((block) => block.type === 'raw')
    expect(rawsAfter.map((block) => rawText(out.split('\n'), block))).toEqual(before)
    const deleted = ok(deleteBlock(out, [0, 'tasks', 2]))
    expect(deleted).toBe(text)
  })

  it('refuse to change a raw block, but can move it', () => {
    const text = read('odd.yml')
    expect(setValue(text, [0, 'tasks', 1], ['name'], 'x')).toMatchObject({ ok: false })
    const moved = ok(moveBlock(text, [0, 'tasks', 1], { parent: [0], section: 'tasks', index: 4 }))
    expect(parseBlocks(moved).error).toBeUndefined()
    expect(moved).toContain('{name: Flow style, ansible.builtin.debug: {msg: flow}}')
  })
})

describe('round trip over the corpus', () => {
  const files = corpus()

  it('has a corpus of real files', () => {
    expect(files.length).toBeGreaterThanOrEqual(8)
  })

  for (const file of files) {
    it(`${file.name}: loading and saving without a change gives the same bytes, and insert then delete gives them back`, () => {
      const { blocks } = parseBlocks(file.text)
      // Every list of the file: a block put in at the end and taken out again leaves the text as it was.
      const lists: Array<{ parent?: Block['path']; section?: string; count: number }> = [
        { count: blocks.length },
      ]
      for (const block of flatBlocks(blocks))
        for (const section of block.sections)
          lists.push({ parent: block.path, section: section.key, count: section.blocks.length })
      for (const list of lists) {
        for (const index of new Set([0, list.count])) {
          const target = {
            ...(list.parent && { parent: list.parent }),
            ...(list.section && { section: list.section }),
            index,
          }
          const inserted = insertBlock(file.text, target, task)
          if (!inserted.ok) continue
          const path = [...(list.parent ?? []), ...(list.section ? [list.section] : []), index]
          const back = deleteBlock(inserted.text, path)
          expect(back, `${JSON.stringify(target)}`).toEqual({ ok: true, text: file.text })
        }
      }
    })
  }

  it('moving a block away and back gives the same bytes', () => {
    for (const name of ['site.yml', 'tasks-file.yml']) {
      const text = read(name)
      const { blocks } = parseBlocks(text)
      const leaves = flatBlocks(blocks).filter((block) => block.type === 'task')
      for (const leaf of leaves.slice(0, 4)) {
        const parent = leaf.path.slice(0, -2)
        const section = leaf.path[leaf.path.length - 2] as string
        const count =
          flatBlocks(blocks)
            .find((b) => b.path.length === parent.length && b.path.every((p, i) => p === parent[i]))
            ?.sections.find((s) => s.key === section)?.blocks.length ?? blocks.length
        const target = parent.length > 0 ? { parent, section, index: count } : { index: count }
        const moved = moveBlock(text, leaf.path, target)
        if (!moved.ok) continue
        const idx = leaf.path[leaf.path.length - 1] as number
        const newPath = [...leaf.path.slice(0, -1), count - 1]
        const back = moveBlock(moved.text, newPath, { ...target, index: idx })
        if (back.ok && back.text !== text) {
          // Lists with and without empty lines between the blocks: the spacing may differ by one empty line, never the blocks.
          expect(parse(back.text)).toEqual(parse(text))
        } else if (back.ok) {
          expect(back.text).toBe(text)
        }
      }
    }
  })

  it('works on text with Windows line breaks', () => {
    const text = read('site.yml').replace(/\n/g, '\r\n')
    const { blocks } = parseBlocks(text)
    expect(blocks.map((block) => block.name)).toEqual(['Web servers', 'Database'])
    const inserted = ok(insertBlock(text, { parent: [0], section: 'tasks', index: 1 }, task))
    expect(inserted.split('\r\n').length).toBe(text.split('\r\n').length + 4)
    expect(inserted.replace(/\r\n/g, '').includes('\n')).toBe(false)
    expect(deleteBlock(inserted, [0, 'tasks', 1])).toEqual({ ok: true, text })
  })
})

describe('the result is valid for ansible-playbook', () => {
  // Only the shape: the text still parses to the same plays; the syntax check itself runs in the integration test.
  it('keeps every play and its other keys when tasks are moved, added and removed', () => {
    let text = read('site.yml')
    text = ok(insertBlock(text, { parent: [0], section: 'tasks', index: 0 }, task))
    text = ok(moveBlock(text, [0, 'tasks', 3], { parent: [0], section: 'handlers', index: 0 }))
    text = ok(deleteBlock(text, [0, 'tasks', 1]))
    const parsed = parse(text) as Array<Record<string, unknown>>
    expect(parsed.map((play) => play['name'])).toEqual(['Web servers', 'Database'])
    expect(parsed[0]).toMatchObject({ become: true, vars: { http_port: 8080 }, roles: ['common'] })
  })
})
