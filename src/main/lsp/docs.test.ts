import { describe, expect, it } from 'vitest'
import type { Controller, RunResult } from '../bridge/controller'
import { markupToMarkdown } from './markup'
import { ModuleDocs, moduleHover, optionHover, parseModuleDoc } from './docs'

const copyJson = JSON.stringify({
  'ansible.builtin.copy': {
    doc: {
      plugin_name: 'ansible.builtin.copy',
      short_description: 'Copy files to remote locations',
      description: [
        'The M(ansible.builtin.copy) module copies a file.',
        'Use C(src) for local files.',
      ],
      options: {
        dest: { type: 'path', required: true, description: ['Remote absolute path.'] },
        mode: {
          type: 'raw',
          description: ['The permissions, as V(0644).'],
          default: 'preserve',
          choices: ['preserve', '0644'],
        },
        attributes: { aliases: ['attr'], description: ['File attributes.'] },
      },
    },
  },
})

describe('parseModuleDoc', () => {
  it('reads the name, descriptions and options with their facts', () => {
    const doc = parseModuleDoc(copyJson, 'ansible.builtin.copy')!
    expect(doc).toMatchObject({
      name: 'ansible.builtin.copy',
      fqcn: 'ansible.builtin.copy',
      shortDescription: 'Copy files to remote locations',
    })
    expect(doc.options['dest']).toEqual({
      name: 'dest',
      type: 'path',
      required: true,
      description: ['Remote absolute path.'],
      aliases: [],
    })
    expect(doc.options['attributes']!.aliases).toEqual(['attr'])
    expect(doc.options['mode']).toMatchObject({
      default: 'preserve',
      choices: ['preserve', '0644'],
      required: false,
    })
  })

  it('finds a module asked for by its short name', () => {
    const doc = parseModuleDoc(
      JSON.stringify({ copy: JSON.parse(copyJson)['ansible.builtin.copy'] }),
      'copy',
    )!
    expect(doc.name).toBe('copy')
    expect(doc.fqcn).toBe('ansible.builtin.copy')
  })

  it('skips the warnings the tool prints before the JSON', () => {
    expect(
      parseModuleDoc(`[WARNING]: something\n${copyJson}`, 'ansible.builtin.copy'),
    ).not.toBeNull()
  })

  it.each(['', 'no json here', '{}', '{"x": {}}', '{broken'])('is null for %j', (stdout) => {
    expect(parseModuleDoc(stdout, 'x')).toBeNull()
  })

  it('takes a description that is one string, and a module without options', () => {
    const doc = parseModuleDoc(
      JSON.stringify({ m: { doc: { description: 'One text.', short_description: 's' } } }),
      'm',
    )!
    expect(doc.description).toEqual(['One text.'])
    expect(doc.options).toEqual({})
  })
})

function fakeController(
  stdoutByModule: Record<string, string>,
  calls: string[][] = [],
): () => Promise<Controller> {
  const controller: Controller = {
    kind: 'local',
    which: () => Promise.resolve('/x/ansible-doc'),
    toControllerPath: (path) => Promise.resolve(path),
    realPath: (path) => Promise.resolve(path),
    run: (_cmd, args) => {
      calls.push([...args])
      const module = args.at(-1)!
      const stdout = stdoutByModule[module]
      return Promise.resolve({
        exitCode: stdout === undefined ? 0 : 0,
        stdout: stdout ?? '{}',
      } as RunResult)
    },
  }
  return () => Promise.resolve(controller)
}

describe('ModuleDocs', () => {
  it('asks ansible-doc once per module, however often and however many at once', async () => {
    const calls: string[][] = []
    const docs = new ModuleDocs({
      controller: fakeController({ 'ansible.builtin.copy': copyJson }, calls),
      findAnsibleDoc: () => Promise.resolve('/x/ansible-doc'),
    })
    const results = await Promise.all([
      docs.get('ansible.builtin.copy'),
      docs.get('ansible.builtin.copy'),
    ])
    await docs.get('ansible.builtin.copy')
    expect(results[0]).toBe(results[1])
    expect(calls).toEqual([['-t', 'module', '-j', 'ansible.builtin.copy']])
  })

  it('remembers that a module does not exist', async () => {
    const calls: string[][] = []
    const docs = new ModuleDocs({
      controller: fakeController({}, calls),
      findAnsibleDoc: () => Promise.resolve('/x/ansible-doc'),
    })
    expect(await docs.get('nope.nothing.here')).toBeNull()
    expect(await docs.get('nope.nothing.here')).toBeNull()
    expect(calls).toHaveLength(1)
  })

  it('is null without ansible-doc, and forgets that when cleared', async () => {
    let tool: string | undefined = undefined
    const calls: string[][] = []
    const docs = new ModuleDocs({
      controller: fakeController({ 'ansible.builtin.copy': copyJson }, calls),
      findAnsibleDoc: () => Promise.resolve(tool),
    })
    expect(await docs.get('ansible.builtin.copy')).toBeNull()
    tool = '/x/ansible-doc'
    docs.clear()
    expect(await docs.get('ansible.builtin.copy')).not.toBeNull()
  })

  it('does not pass anything but a module name to the tool', async () => {
    const calls: string[][] = []
    const docs = new ModuleDocs({
      controller: fakeController({}, calls),
      findAnsibleDoc: () => Promise.resolve('/x/ansible-doc'),
    })
    for (const name of ['', '--help', '-t', 'a b', 'a;b', '$(id)', '../x', 'a\nb']) {
      expect(await docs.get(name)).toBeNull()
    }
    expect(calls).toEqual([])
  })

  it('is null when the tool fails or cannot be run', async () => {
    const failing: Controller = {
      kind: 'local',
      which: () => Promise.resolve('/x'),
      toControllerPath: (p) => Promise.resolve(p),
      realPath: (p) => Promise.resolve(p),
      run: () => Promise.reject(new Error('spawn failed')),
    }
    const docs = new ModuleDocs({
      controller: () => Promise.resolve(failing),
      findAnsibleDoc: () => Promise.resolve('/x'),
    })
    expect(await docs.get('ansible.builtin.copy')).toBeNull()
  })

  it('runs only a few at a time', async () => {
    let running = 0
    let most = 0
    const controller: Controller = {
      kind: 'local',
      which: () => Promise.resolve('/x'),
      toControllerPath: (p) => Promise.resolve(p),
      realPath: (p) => Promise.resolve(p),
      run: async () => {
        running++
        most = Math.max(most, running)
        await new Promise((resolve) => setTimeout(resolve, 20))
        running--
        return { exitCode: 0, stdout: '{}' } as RunResult
      },
    }
    const docs = new ModuleDocs({
      controller: () => Promise.resolve(controller),
      findAnsibleDoc: () => Promise.resolve('/x'),
      concurrency: 2,
    })
    await Promise.all(Array.from({ length: 8 }, (_, i) => docs.get(`mod.number${i}`)))
    expect(most).toBe(2)
  })
})

describe('hover texts', () => {
  const doc = parseModuleDoc(copyJson, 'ansible.builtin.copy')!

  it('describes a module: name, what it does, and required parameters first', () => {
    const text = moduleHover(doc)
    expect(text).toContain('**ansible.builtin.copy** — Copy files to remote locations')
    expect(text).toContain('The `ansible.builtin.copy` module copies a file\\.')
    expect(text.indexOf('`dest`')).toBeLessThan(text.indexOf('`attributes`'))
    expect(text).toContain('- `dest` *(path, required)*: Remote absolute path\\.')
  })

  it('describes a parameter with choices, default and aliases', () => {
    const text = optionHover(doc, doc.options['mode']!)
    expect(text).toContain('**mode** *(raw)* — `ansible.builtin.copy`')
    expect(text).toContain('Choices: `preserve`, `0644`')
    expect(text).toContain('Default: `preserve`')
    expect(optionHover(doc, doc.options['attributes']!)).toContain('Aliases: `attr`')
  })

  it('shortens a long list of parameters', () => {
    const options = Object.fromEntries(
      Array.from({ length: 50 }, (_, i) => [
        `p${String(i).padStart(2, '0')}`,
        { name: `p${i}`, required: false, description: [], aliases: [] },
      ]),
    )
    const text = moduleHover({ ...doc, options })
    expect(text).toContain('… and 10 more')
  })
})

describe('markupToMarkdown', () => {
  it.each([
    ['C(code) and V(value) and O(opt)', '`code` and `value` and `opt`'],
    ['I(italic) and B(bold)', '*italic* and **bold**'],
    ['M(ansible.builtin.copy)', '`ansible.builtin.copy`'],
    ['L(the docs,https://example.com/x)', 'the docs'],
    ['R(see here,ansible_collections.x.y)', 'see here'],
    ['U(https://example.com)', '`https://example.com`'],
    ['E(HOME)', '`$HOME`'],
    ['C(a(b)) nested', '`a(b)` nested'],
    ['before HORIZONTALLINE after', 'before \n\n---\n\n after'],
  ])('%s', (input, expected) => {
    expect(markupToMarkdown(input)).toBe(expected)
  })

  it('escapes what Markdown would act on in the text around the markup, not inside code', () => {
    expect(markupToMarkdown('a_b *c* <script> C(x_y*z)')).toBe('a\\_b \\*c\\* \\<script\\> `x_y*z`')
  })

  it('does not take other capital letters followed by a bracket for markup', () => {
    expect(markupToMarkdown('Note(1) and X(y)')).toBe('Note\\(1\\) and X\\(y\\)')
  })
})
