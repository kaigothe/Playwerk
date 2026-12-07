import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LspEvent } from '@shared/lsp'
import { parseModuleDoc, type ModuleDoc, type ModuleDocs } from './docs'
import { LanguageServerHost } from './host'
import { nodeServerSpawner } from './process'
import { languageIdFor, LspService } from './service'

const fakeServer = resolve(import.meta.dirname, '../../../test/fixtures/fake-language-server.cjs')
const root = resolve(import.meta.dirname, '../../../test/fixtures/projekt-basis')

const copyDoc = parseModuleDoc(
  JSON.stringify({
    'ansible.builtin.copy': {
      doc: {
        plugin_name: 'ansible.builtin.copy',
        short_description: 'Copy files',
        description: ['Copies files.'],
        options: {
          src: { description: ['Source.'], type: 'path' },
          dest: { description: ['Target.'], required: true },
          mode: { description: [] },
        },
      },
    },
  }),
  'ansible.builtin.copy',
) as ModuleDoc

function docsWith(known: Record<string, ModuleDoc>): ModuleDocs {
  return {
    get: (name: string) => Promise.resolve(known[name] ?? null),
    clear: () => undefined,
  } as unknown as ModuleDocs
}

const services: LspService[] = []
afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.stop()))
})

function makeService(
  options: {
    root?: () => string | undefined
    env?: Record<string, string>
    docs?: ModuleDocs
  } = {},
) {
  const hosts: LanguageServerHost[] = []
  const currentRoot = options.root ?? (() => root)
  const service = new LspService({
    getRoot: () => Promise.resolve(currentRoot()),
    createHost: () => {
      const host = new LanguageServerHost({
        spawn: nodeServerSpawner(fakeServer, {
          args: [],
          env: { ...(process.env as Record<string, string>), ...options.env },
        }),
        settings: () => ({}),
        restartDelayMs: 20,
      })
      hosts.push(host)
      return host
    },
    docs: options.docs ?? docsWith({ 'ansible.builtin.copy': copyDoc }),
    fileExists: (path) => Promise.resolve(path === 'roles/common/tasks/main.yml'),
    validationDelayMs: 30,
  })
  services.push(service)
  const events: LspEvent[] = []
  service.subscribe((event) => events.push(event))
  return { service, events, hosts }
}

const diagnosticsFor = (events: LspEvent[], path: string) =>
  events.filter(
    (e): e is Extract<LspEvent, { type: 'diagnostics' }> =>
      e.type === 'diagnostics' && e.path === path,
  )

const waitFor = async (check: () => boolean, timeout = 8000) => {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error('timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
}

const play = 'playbooks/site.yml'
const playText = `- hosts: all
  tasks:
    - name: Copy
      ansible.builtin.copy:
        src: a
        dest: b
        mod: "0644"
`

describe('languageIdFor', () => {
  it.each([
    ['playbooks/site.yml', '', 'ansible'],
    ['roles/web/tasks/main.yml', '', 'ansible'],
    ['roles/web/handlers/main.yaml', '', 'ansible'],
    ['site.yml', '- hosts: all\n  tasks: []\n', 'ansible'],
    ['site.yml', '- name: x\n  hosts: web\n', 'ansible'],
    ['site.yml', '- import_playbook: other.yml\n', 'ansible'],
    ['inventory/group_vars/all.yml', 'a: 1\n', 'yaml'],
    ['k8s/deployment.yml', 'apiVersion: v1\nkind: Pod\n', 'yaml'],
    ['README.md', '- hosts: all', undefined],
    ['roles/web/templates/x.conf.j2', '', undefined],
    ['script.sh', '', undefined],
  ])('%s → %s', (path, text, expected) => {
    expect(languageIdFor(path, text)).toBe(expected)
  })
})

describe('status', () => {
  it('tells the status as the server starts, and a late listener hears the current one', async () => {
    const { service, events } = makeService()
    await service.openDocument(play, playText, 1)
    await waitFor(() => events.some((e) => e.type === 'status' && e.status.state === 'ready'))
    expect(
      events
        .filter((e) => e.type === 'status')
        .map((e) => (e as { status: { state: string } }).status.state),
    ).toEqual(['stopped', 'starting', 'ready'])
    const late: LspEvent[] = []
    service.subscribe((event) => late.push(event))
    expect(late[0]).toEqual({ type: 'status', status: { state: 'ready' } })
  })
})

describe('diagnostics', () => {
  it("shows the server's findings and Playwerk's own, together, at project-relative paths", async () => {
    const { service, events } = makeService()
    await service.openDocument(play, `${playText}      # BAD\n`, 1)
    await waitFor(
      () =>
        diagnosticsFor(events, play).some((e) => e.diagnostics.some((d) => d.source === 'fake')) &&
        diagnosticsFor(events, play).some((e) =>
          e.diagnostics.some((d) => d.source === 'Playwerk'),
        ),
    )

    const all = diagnosticsFor(events, play).at(-1)!.diagnostics
    const bySource = (source: string) => all.filter((d) => d.source === source)
    expect(bySource('fake')).toEqual([
      expect.objectContaining({ message: 'found BAD', severity: 'error', line: 8 }),
    ])
    expect(bySource('Playwerk')).toEqual([
      expect.objectContaining({
        message: 'Unknown parameter "mod" for ansible.builtin.copy. Did you mean "mode"?',
        line: 7,
        column: 9,
      }),
    ])
  })

  it('replaces the own findings when the text changes, and drops them when the mistake is gone', async () => {
    const { service, events } = makeService()
    await service.openDocument(play, playText, 1)
    await waitFor(() => diagnosticsFor(events, play).some((e) => e.diagnostics.length > 0))

    await service.changeDocument(play, playText.replace('mod:', 'mode:'), 2)
    await waitFor(() => diagnosticsFor(events, play).at(-1)!.diagnostics.length === 0)
  })

  it('does not report an answer for text that has been replaced since', async () => {
    let release: () => void = () => undefined
    const slow = {
      get: async (name: string) => {
        await new Promise<void>((resolve) => (release = resolve))
        return name === 'ansible.builtin.copy' ? copyDoc : null
      },
      clear: () => undefined,
    } as unknown as ModuleDocs
    const { service, events } = makeService({ docs: slow })
    await service.openDocument(play, playText, 1)
    await waitFor(() => true)
    await new Promise((resolve) => setTimeout(resolve, 50))
    await service.changeDocument(play, playText.replace('mod:', 'mode:'), 2) // fixed while the check for v1 is waiting
    release()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(
      diagnosticsFor(events, play)
        .flatMap((e) => e.diagnostics)
        .filter((d) => d.source === 'Playwerk'),
    ).toEqual([])
  })

  it('does not run the own check for plain YAML, only for Ansible files', async () => {
    const { service, events } = makeService()
    await service.openDocument(
      'inventory/group_vars/all.yml',
      'ansible.builtin.copy:\n  nope: 1\n',
      1,
    )
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(
      diagnosticsFor(events, 'inventory/group_vars/all.yml').flatMap((e) => e.diagnostics),
    ).toEqual([])
  })

  it('clears the findings when the document is closed', async () => {
    const { service, events } = makeService()
    await service.openDocument(play, playText, 1)
    await waitFor(() => diagnosticsFor(events, play).some((e) => e.diagnostics.length > 0))
    await service.closeDocument(play)
    expect(diagnosticsFor(events, play).at(-1)!.diagnostics).toEqual([])
  })

  it('drops what the server finds on a #| documentation line', async () => {
    const { service, events } = makeService()
    await service.openDocument(play, '#| the BAD word\nkey: BAD\n', 1)
    await waitFor(() => diagnosticsFor(events, play).some((e) => e.diagnostics.length > 0))
    await new Promise((resolve) => setTimeout(resolve, 100))
    const lines = diagnosticsFor(events, play).flatMap((e) => e.diagnostics.map((d) => d.line))
    expect(lines.length).toBeGreaterThan(0)
    expect(new Set(lines)).toEqual(new Set([2]))
  })

  it('does not take diagnostics for files outside the project or not open', async () => {
    const { service, events } = makeService()
    await service.openDocument(play, 'BAD', 1)
    await waitFor(() => diagnosticsFor(events, play).length > 0)
    expect(diagnosticsFor(events, '..').length).toBe(0)
    expect(events.every((e) => e.type === 'status' || !e.path.startsWith('/'))).toBe(true)
  })
})

describe('hover', () => {
  it('asks the server, with 0-based positions, and answers in Markdown', async () => {
    const { service } = makeService()
    await service.openDocument(play, 'text', 3)
    await waitFor(() => service.currentStatus.state === 'ready')
    expect(await service.hover(play, 5, 12)).toMatchObject({
      markdown: expect.stringContaining('hover at 4:11 v3'),
    })
  })

  it('falls back to ansible-doc when the server is not ready: for a module name and for a parameter', async () => {
    const { service } = makeService({ env: { FAKE_LS_EXIT_ON_START: '1' } })
    await service.openDocument(play, playText, 1)
    // module name, line 4: "      ansible.builtin.copy:" (columns 7 to 27)
    const module = await service.hover(play, 4, 12)
    expect(module?.markdown).toContain('**ansible.builtin.copy** — Copy files')
    expect(module?.range).toMatchObject({ line: 4, column: 7 })

    const param = await service.hover(play, 6, 10) // "dest"
    expect(param?.markdown).toContain('**dest** *(required)*')
    expect(await service.hover(play, 7, 10)).toBeNull() // "mod": no such parameter
    expect(await service.hover(play, 1, 3)).toBeNull() // not a module or parameter
  })

  it('has nothing for a document that is not open', async () => {
    const { service } = makeService()
    expect(await service.hover(play, 1, 1)).toBeNull()
  })
})

describe('completion and definition', () => {
  it('converts the completion list', async () => {
    const { service } = makeService()
    await service.openDocument(play, 'text', 1)
    await waitFor(() => service.currentStatus.state === 'ready')
    const result = await service.complete(play, 1, 1)
    expect(result.items.map((i) => [i.label, i.kind])).toEqual([
      ['alpha', 'property'],
      ['beta', 'property'],
    ])
  })

  it('is empty, quickly, while the server is not ready', async () => {
    const { service } = makeService({ env: { FAKE_LS_NO_INIT: '1' } })
    await service.openDocument(play, 'text', 1)
    expect(await service.complete(play, 1, 1)).toEqual({ items: [], isIncomplete: false })
    expect(await service.definition(play, 1, 1)).toEqual([])
  })

  it('finds a role and an included file even while the server is not ready', async () => {
    const { service } = makeService({ env: { FAKE_LS_NO_INIT: '1' } })
    const text = '- hosts: all\n  roles:\n    - common\n'
    await service.openDocument(play, text, 1)
    expect(await service.definition(play, 3, 8)).toEqual([
      { path: 'roles/common/tasks/main.yml', line: 1, column: 1 },
    ])
  })

  it('gives locations inside the project as relative paths', async () => {
    const { service } = makeService()
    await service.openDocument(play, 'text', 1)
    await waitFor(() => service.currentStatus.state === 'ready')
    expect(await service.definition(play, 1, 1)).toEqual([{ path: play, line: 1, column: 1 }])
  })
})

describe('projects', () => {
  it('starts another server, with other documents, when the project changes', async () => {
    let current: string | undefined = root
    const { service, hosts } = makeService({ root: () => current })
    await service.openDocument(play, 'text', 1)
    await waitFor(() => service.currentStatus.state === 'ready')

    current = resolve(root, 'roles')
    await service.openDocument('x/tasks/main.yml', 'text', 1)
    expect(hosts).toHaveLength(2)
    expect(await service.hover(play, 1, 1)).toBeNull() // the first project's document is gone
  })

  it('stops the server when the project is closed', async () => {
    let current: string | undefined = root
    const { service, hosts } = makeService({ root: () => current })
    await service.openDocument(play, 'text', 1)
    await waitFor(() => service.currentStatus.state === 'ready')
    current = undefined
    await service.openDocument(play, 'text', 1)
    expect(service.currentStatus.state).toBe('stopped')
    await waitFor(() => hosts[0]!.status.state === 'stopped')
  })

  it('refuses paths that are not inside the project', async () => {
    const { service } = makeService()
    await expect(service.openDocument('../outside.yml', 'x', 1)).rejects.toThrow()
    await expect(service.hover('/etc/passwd', 1, 1)).rejects.toThrow()
  })
})
