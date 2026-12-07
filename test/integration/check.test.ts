import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRole } from '../../src/main/workspace/actions'
import { describe, expect, it } from 'vitest'
import { LocalController } from '../../src/main/bridge/local-controller'
import { CheckInputError, CheckService } from '../../src/main/check/service'
import { hasCommand, isCI, repoRoot } from './helpers'

const available = (await hasCommand('ansible-lint')) && (await hasCommand('ansible-playbook'))
const env = process.env as Record<string, string>
const controller = new LocalController(env)
const root = resolve(repoRoot, 'test/fixtures/projekt-fehler')

const service = (overrides: { locateTool?: (tool: string) => Promise<string | undefined> } = {}) =>
  new CheckService({
    getRoot: () => Promise.resolve(root),
    inventory: () => Promise.resolve(undefined),
    controller: () => Promise.resolve(controller),
    locateTool: overrides.locateTool ?? ((tool) => controller.which(tool)),
    toolEnv: () => Promise.resolve(env),
    vaultSession: () => Promise.resolve(undefined),
  })

describe.skipIf(!available && !isCI)('checks with ansible-lint and the syntax check', () => {
  it('a new role from the file tree has nothing for ansible-lint to find', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pw-role-'))
    try {
      await mkdir(join(dir, 'roles'))
      await createRole(dir, 'roles', 'web_server')
      const result = await new CheckService({
        getRoot: () => Promise.resolve(dir),
        inventory: () => Promise.resolve(undefined),
        controller: () => Promise.resolve(controller),
        locateTool: (tool) => controller.which(tool),
        toolEnv: () => Promise.resolve(env),
        vaultSession: () => Promise.resolve(undefined),
      }).lint()
      if (result.status !== 'ok') throw new Error(JSON.stringify(result))
      expect(result.findings).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 180_000)

  it('says nothing about the #| documentation lines, but still finds other problems', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pw-doc-'))
    try {
      await mkdir(join(dir, 'playbooks'))
      const long = 'x'.repeat(200)
      await writeFile(
        join(dir, 'playbooks', 'doc.yml'),
        [
          '---',
          '- name: Doc',
          '  hosts: all',
          '  vars:',
          `    #| Der Port, **fett**. ${long}`,
          '    #|Kein Leerzeichen',
          '    web_port: 80',
          '  tasks:',
          '    - name: Nothing',
          '      ansible.builtin.debug:',
          '        msg: "{{ web_port }}"',
          '      when: web_port == 80',
          '    #Kein Leerzeichen, aber ein gewoehnlicher Kommentar',
          '',
        ].join('\n'),
      )
      const result = await new CheckService({
        getRoot: () => Promise.resolve(dir),
        inventory: () => Promise.resolve(undefined),
        controller: () => Promise.resolve(controller),
        locateTool: (tool) => controller.which(tool),
        toolEnv: () => Promise.resolve(env),
        vaultSession: () => Promise.resolve(undefined),
      }).lint()
      if (result.status !== 'ok') throw new Error(JSON.stringify(result))
      const lines = result.findings.filter((f) => f.path === 'playbooks/doc.yml').map((f) => f.line)
      // Lines 5 and 6 are documentation; line 13 is an ordinary comment and is still reported.
      expect(lines).not.toContain(5)
      expect(lines).not.toContain(6)
      expect(lines).toContain(13)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 180_000)

  it('finds the deliberate mistakes of the test project: rule, file and line', async () => {
    const result = await service().lint()
    if (result.status !== 'ok') throw new Error(JSON.stringify(result))
    const found = result.findings.filter((finding) => finding.path === 'playbooks/lint-fehler.yml')
    const at = (rule: string) => found.find((finding) => finding.rule?.startsWith(rule))
    expect(at('name[play]')).toMatchObject({ line: 2, severity: 'error' })
    expect(at('name[casing]')).toMatchObject({ line: 4 })
    expect(at('fqcn[action-core]')).toMatchObject({ line: 5 })
    expect(at('yaml[octal-values]')).toMatchObject({ line: 8 })
    expect(found.every((finding) => finding.docUrl?.startsWith('https://docs.ansible.com/'))).toBe(
      true,
    )
    // The clean playbook has nothing.
    expect(result.findings.filter((finding) => finding.path === 'playbooks/sauber.yml')).toEqual([])
    // Worst first.
    expect(result.findings[0]!.severity).toBe('error')
  }, 180_000)

  it('checks one file', async () => {
    const result = await service().lint('playbooks/sauber.yml')
    expect(result).toEqual({ status: 'ok', findings: [] })
  }, 120_000)

  it('finds the syntax error of the broken playbook, at its line', async () => {
    const result = await service().syntax('playbooks/syntax-fehler.yml')
    if (result.status !== 'ok') throw new Error(JSON.stringify(result))
    expect(result.findings).toHaveLength(1)
    expect(result.findings[0]).toMatchObject({
      source: 'syntax',
      path: 'playbooks/syntax-fehler.yml',
      line: 4,
    })
    expect(result.findings[0]!.message).toMatch(/conflicting action|bogus_key/)
  }, 120_000)

  it('has no syntax finding for a good playbook', async () => {
    expect(await service().syntax('playbooks/sauber.yml')).toEqual({ status: 'ok', findings: [] })
  }, 120_000)

  it('says which tool is missing, and refuses paths outside the project', async () => {
    const none = service({ locateTool: () => Promise.resolve(undefined) })
    expect(await none.lint()).toEqual({ status: 'missing-tool', tool: 'ansible-lint' })
    expect(await none.syntax('playbooks/sauber.yml')).toEqual({
      status: 'missing-tool',
      tool: 'ansible-playbook',
    })
    await expect(service().lint('../x')).rejects.toBeInstanceOf(CheckInputError)
    await expect(service().syntax('/etc/passwd')).rejects.toBeInstanceOf(CheckInputError)
  })
})

describe.skipIf(!available && !isCI)('documentation comments', () => {
  it('leave the syntax check as it was: a playbook with #| comments passes', async () => {
    const { mkdtemp, writeFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-doc-'))
    await writeFile(
      join(dir, 'doc.yml'),
      [
        '#| # Title',
        '#| Documentation with **Markdown**, a [link](https://example.com) and `code`.',
        '- name: Documented',
        '  hosts: localhost',
        '  gather_facts: false',
        '  vars:',
        '    #| The port the thing listens on.',
        '    #| <script>alert(1)</script> [x](javascript:alert(1))',
        '    web_port: 80',
        '  tasks:',
        '    - name: Say it',
        '      ansible.builtin.debug:',
        '        msg: "{{ web_port }}"',
        '',
      ].join('\n'),
    )
    const documented = new CheckService({
      getRoot: () => Promise.resolve(dir),
      inventory: () => Promise.resolve(undefined),
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vaultSession: () => Promise.resolve(undefined),
    })
    expect(await documented.syntax('doc.yml')).toEqual({ status: 'ok', findings: [] })
  }, 120_000)
})
