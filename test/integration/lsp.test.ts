import { execSync } from 'node:child_process'
import { rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { LspEvent } from '@shared/lsp'
import { LocalController } from '../../src/main/bridge/local-controller'
import { ModuleDocs } from '../../src/main/lsp/docs'
import { LanguageServerHost } from '../../src/main/lsp/host'
import { nodeServerSpawner } from '../../src/main/lsp/process'
import { LspService } from '../../src/main/lsp/service'
import { serverSettings } from '../../src/main/lsp/setup'
import { fixtureProject, hasCommand, isCI, repoRoot } from './helpers'

const toolsAvailable = (await hasCommand('ansible-doc')) && (await hasCommand('ansible-lint'))

/**
 * The language server needs Node 24. CI has it; a machine with an older Node runs it with the
 * Node that ships inside Electron, which is how the app starts it too.
 */
function nodeExecutable(): string {
  if (Number(process.versions.node.split('.')[0]) >= 24) return process.execPath
  return createRequire(import.meta.url)('electron') as string
}

const entry = resolve(repoRoot, 'node_modules/@ansible/ansible-language-server/dist/cli.cjs')
const env = process.env as Record<string, string>
const controller = new LocalController(env)

const playbook = `- name: Hover test
  hosts: all
  gather_facts: false
  tasks:
    - name: Copy a file
      ansible.builtin.copy:
        src: a
        dest: /tmp/b
        mod: "0644"
        bogus_param: 1

    - name: Install
      ansible.builtin.apt:
        name: nginx

    - name: Third
      ansible.builtin.copy:
        
`
const file = 'playbooks/hover.yml'
const roleFile = 'playbooks/uses-role.yml'
const rolePlaybook = `- name: Uses a role
  hosts: all
  gather_facts: false
  roles:
    - common
  tasks:
    - name: Include it
      ansible.builtin.include_role:
        name: webserver
`

/**
 * The real Ansible language server and the real ansible-doc. Skipped on a machine without them,
 * never in CI: there a missing tool must fail the run, not hide the tests.
 */
describe.skipIf(!toolsAvailable && !isCI)('language server with Ansible', () => {
  let service: LspService
  const events: LspEvent[] = []
  let serverPid: number | undefined

  beforeAll(async () => {
    const docs = new ModuleDocs({
      controller: () => Promise.resolve(controller),
      findAnsibleDoc: () => controller.which('ansible-doc'),
    })
    service = new LspService({
      getRoot: () => Promise.resolve(fixtureProject),
      docs,
      fileExists: async (path) =>
        (await stat(resolve(fixtureProject, path)).catch(() => undefined))?.isFile() ?? false,
      createHost: () => {
        const host = new LanguageServerHost({
          spawn: nodeServerSpawner(entry, {
            env: { ...env, NO_COLOR: '1', ANSIBLE_NOCOLOR: '1', ANSIBLE_FORCE_COLOR: '0' },
            executable: nodeExecutable(),
          }),
          settings: () => serverSettings({}),
        })
        return host
      },
    })
    service.subscribe((event) => events.push(event))
    await service.openDocument(file, playbook, 1)
    await service.openDocument(roleFile, rolePlaybook, 1)
    await waitUntil(() => service.currentStatus.state === 'ready', 60_000)
    serverPid = service.serverPid
  }, 90_000)

  afterAll(async () => {
    await service?.stop()
  })

  /** Hover and completion need the cursor where the text is; this finds it by a marker line. */
  const position = (needle: string, offset = 0) => {
    const lines = playbook.split('\n')
    const index = lines.findIndex((line) => line.includes(needle))
    return { line: index + 1, column: lines[index]!.indexOf(needle) + 1 + offset }
  }

  it('starts, and says it is ready', () => {
    expect(service.currentStatus).toEqual({ state: 'ready' })
    expect(serverPid).toBeGreaterThan(0)
  })

  it('hover over ansible.builtin.copy gives the documentation of the module', async () => {
    const { line, column } = position('ansible.builtin.copy', 4)
    const hover = await service.hover(file, line, column)
    expect(hover).not.toBeNull()
    expect(hover!.markdown).toMatch(/Copy files to remote locations/)
    expect(hover!.markdown.length).toBeGreaterThan(200)
  }, 60_000)

  it('hover over a module the server has no text for still gives the documentation (from ansible-doc)', async () => {
    const { line, column } = position('ansible.builtin.apt', 4)
    const hover = await service.hover(file, line, column)
    expect(hover).not.toBeNull()
    expect(hover!.markdown).toMatch(/apt/i)
  }, 60_000)

  it('hover over a parameter says what it is for', async () => {
    const { line, column } = position('src: a', 1)
    const hover = await service.hover(file, line, column)
    expect(hover).not.toBeNull()
    expect(hover!.markdown).toMatch(/path|file|copy/i)
  }, 60_000)

  it('a wrong parameter name produces a diagnostic, at the parameter, with a suggestion', async () => {
    await waitUntil(() => diagnosticsOf(events).some((d) => d.message.includes('"mod"')), 30_000)
    const diagnostic = diagnosticsOf(events).find((d) => d.message.includes('"mod"'))!
    const at = position('mod: "0644"')
    expect(diagnostic).toMatchObject({
      severity: 'error',
      source: 'Playwerk',
      line: at.line,
      column: at.column,
      message: 'Unknown parameter "mod" for ansible.builtin.copy. Did you mean "mode"?',
    })
    expect(diagnosticsOf(events).some((d) => d.message.includes('"bogus_param"'))).toBe(true)
  }, 60_000)

  it('checks the file with ansible-lint again after it was saved', async () => {
    const path = 'playbooks/zz-saved.yml'
    const disk = resolve(fixtureProject, path)
    const messagesOf = () => {
      const last = events.filter((e) => e.type === 'diagnostics' && e.path === path).at(-1)
      return last?.type === 'diagnostics' ? last.diagnostics.map((d) => d.message) : []
    }
    const task = (name: string) =>
      `    - name: ${name}\n      ansible.builtin.debug:\n        msg: hi\n`
    const header = '---\n- name: Saved\n  hosts: all\n  tasks:\n'
    const messy = `${header}${task('One')}\n\n\n\n${task('Two')}`
    const tidy = `${header}${task('One')}\n${task('Two')}`
    try {
      await writeFile(disk, messy)
      await service.openDocument(path, messy, 1)
      await waitUntil(() => messagesOf().some((m) => m.includes('Too many blank lines')), 60_000)

      // The user fixes it and saves: the file on disk is now the tidy one.
      await writeFile(disk, tidy)
      await service.changeDocument(path, tidy, 2)
      await service.saveDocument(path)
      await waitUntil(() => !messagesOf().some((m) => m.includes('Too many blank lines')), 60_000)
    } finally {
      await service.closeDocument(path)
      await rm(disk, { force: true })
    }
  }, 150_000)

  it('does not report the parameters that exist', async () => {
    const messages = diagnosticsOf(events).map((d) => d.message)
    expect(messages.some((m) => m.includes('"src"') || m.includes('"dest"'))).toBe(false)
  })

  it('completes the parameters of a module', async () => {
    const { line } = position('Third')
    // The cursor on the empty line after "ansible.builtin.copy:" at the indent of a parameter.
    const result = await service.complete(file, line + 2, 9)
    const labels = result.items.map((item) => item.label)
    expect(labels).toEqual(expect.arrayContaining(['mode', 'owner']))
  }, 60_000)

  it("leaves out definitions that lie outside the project (the module's Python code)", async () => {
    const { line, column } = position('ansible.builtin.copy', 4)
    const locations = await service.definition(file, line, column)
    expect(
      locations.every(
        (location) => !location.path.startsWith('/') && !location.path.startsWith('..'),
      ),
    ).toBe(true)
  }, 60_000)

  it('go to definition of a role name leads into the role, in the roles list and in include_role', async () => {
    const lines = rolePlaybook.split('\n')
    const endOf = (needle: string) => {
      const line = lines.findIndex((l) => l.includes(needle))
      return { line: line + 1, column: lines[line]!.indexOf(needle) + needle.length }
    }
    const inRolesList = endOf('- common')
    const inInclude = endOf('name: webserver')
    expect(await service.definition(roleFile, inRolesList.line, inRolesList.column)).toEqual([
      { path: 'roles/common/tasks/main.yml', line: 1, column: 1 },
    ])
    expect(await service.definition(roleFile, inInclude.line, inInclude.column)).toEqual([
      { path: 'roles/webserver/tasks/main.yml', line: 1, column: 1 },
    ])
  }, 60_000)

  it('keeps the server within a modest amount of memory', () => {
    // The whole app has 600 MB in M1-08's acceptance; the server must not take half of it.
    const rss = Number(
      // ps reports kilobytes.
      execSync(`ps -o rss= -p ${serverPid}`).toString().trim(),
    )
    expect(rss / 1024).toBeLessThan(300)
  })
})

function diagnosticsOf(events: LspEvent[]) {
  const last = events.filter((e) => e.type === 'diagnostics' && e.path === file).at(-1)
  return last?.type === 'diagnostics' ? last.diagnostics : []
}

async function waitUntil(check: () => boolean, timeoutMs: number): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
