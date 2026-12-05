import { cp, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { isVaulted } from '../../src/shared/live'
import { LocalController } from '../../src/main/bridge/local-controller'
import { LiveService } from '../../src/main/live/service'
import { fixtureProject, fixtureVaultPassFile, hasCommand, isCI } from './helpers'

const available =
  (await hasCommand('ansible')) &&
  (await hasCommand('ansible-inventory')) &&
  (await hasCommand('ansible-playbook'))
const env = process.env as Record<string, string>
const controller = new LocalController(env)

describe.skipIf(!available && !isCI)('live values with ansible', () => {
  let root: string
  let cache: string
  let clock = new Date('2026-12-04T10:00:00Z')

  beforeAll(async () => {
    const base = await mkdtemp(join(tmpdir(), 'playwerk-live-'))
    root = join(base, 'project')
    cache = join(base, 'cache')
    await cp(fixtureProject, root, { recursive: true })
    await mkdir(join(root, 'inventory/group_vars'), { recursive: true })
    // A local host with the facts Ansible can really gather on this computer.
    await writeFile(
      join(root, 'inventory/local.yml'),
      `all:
  hosts:
    here:
      ansible_connection: local
      ansible_python_interpreter: "{{ ansible_playbook_python }}"
      host_var: from host
      shared: host wins
`,
    )
    await writeFile(
      join(root, 'playbooks/live.yml'),
      `- name: Live play
  hosts: all
  vars:
    shared: play wins
    play_only: 42
  vars_files:
    - extra.yml
  tasks:
    - name: Must never run
      ansible.builtin.fail:
        msg: the project's tasks are not run
`,
    )
    await writeFile(join(root, 'playbooks/extra.yml'), 'from_file: yes please\n')
  })

  const make = (session = () => Promise.resolve(undefined as never)) =>
    new LiveService({
      getRoot: () => Promise.resolve(root),
      inventory: {
        sources: () =>
          Promise.resolve({ sources: ['inventory/local.yml'], preferred: 'inventory/local.yml' }),
      },
      controller: () => Promise.resolve(controller),
      locateTool: (tool: string) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vaultSession: session,
      cacheDir: () => cache,
      now: () => clock,
      setupArgs: 'gather_subset=!all,!min,env',
    } as never)

  it('gives the variables of a host as Ansible reports them', async () => {
    const result = await make().host('here')
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.live.vars).toMatchObject({ host_var: 'from host', shared: 'host wins' })
    expect(result.live.playVars).toEqual({})
  })

  it("adds what a play's vars and vars_files give, and runs none of its tasks", async () => {
    const result = await make().host('here', undefined, {
      playbook: 'playbooks/live.yml',
      play: 'Live play',
    })
    expect(result.status === 'failed' ? result.message : result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.live.playVars).toMatchObject({
      shared: 'play wins',
      play_only: 42,
      from_file: 'yes please',
      host_var: 'from host',
    })
    // No magic variables, and the helper file is gone again.
    expect(Object.keys(result.live.playVars).some((name) => name.startsWith('ansible_'))).toBe(
      false,
    )
    expect(
      (await readdir(join(root, 'playbooks'))).some((f) => f.startsWith('.playwerk-live')),
    ).toBe(false)
  })

  it('never reports a vault value in the clear', async () => {
    const service = new LiveService({
      getRoot: () => Promise.resolve(root),
      inventory: {
        sources: () =>
          Promise.resolve({ sources: ['inventory/hosts.yml'], preferred: 'inventory/hosts.yml' }),
      },
      controller: () => Promise.resolve(controller),
      locateTool: (tool: string) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vaultSession: () =>
        Promise.resolve({
          args: ['--vault-password-file', fixtureVaultPassFile],
          env: {},
          close: () => Promise.resolve(),
        }),
      cacheDir: () => cache,
    } as never)
    const result = await service.host('prod-web-01')
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(isVaulted(result.live.vars['db_password'])).toBe(true)
  })

  it('loads the facts of a host and caches them with the time', async () => {
    clock = new Date('2026-12-04T10:00:00Z')
    const first = await make().facts('here')
    expect(first.status).toBe('ok')
    if (first.status !== 'ok') return
    expect(first.cached).toBe(false)
    expect(first.collectedAt).toBe('2026-12-04T10:00:00.000Z')
    expect(first.facts['ansible_env']).toBeTruthy()

    clock = new Date('2026-12-04T11:00:00Z')
    const second = await make().facts('here')
    expect(second).toMatchObject({ status: 'ok', cached: true, collectedAt: first.collectedAt })

    const fresh = await make().facts('here', undefined, true)
    expect(fresh).toMatchObject({
      status: 'ok',
      cached: false,
      collectedAt: '2026-12-04T11:00:00.000Z',
    })
    expect(
      await readFile(join(cache, 'facts', (await readdir(join(cache, 'facts')))[0]!), 'utf8'),
    ).toContain('2026-12-04T11:00')
  })

  it('refuses a host name that is no host name', async () => {
    await expect(make().host('--evil')).rejects.toThrow()
    await expect(make().facts('a b')).rejects.toThrow()
  })
})

describe('values that may come from an encrypted file', () => {
  // Ansible before 2.22 prints values from vault files in the clear; Playwerk must not pass them on.
  const stub = (
    vars: Record<string, unknown>,
    encryptedFiles: number,
    vaultFileVars?: () => Promise<Record<string, unknown> | undefined>,
  ) =>
    new LiveService({
      getRoot: () => Promise.resolve('/p'),
      inventory: { sources: () => Promise.resolve({ sources: ['inv'], preferred: 'inv' }) },
      controller: () =>
        Promise.resolve({
          run: () =>
            Promise.resolve({
              exitCode: 0,
              stdout: JSON.stringify(vars),
              stderr: '',
            }),
        } as never),
      locateTool: () => Promise.resolve('/bin/ansible-inventory'),
      toolEnv: () => Promise.resolve({}),
      vaultSession: () => Promise.resolve(undefined),
      cacheDir: () => '/nowhere',
      knownNames: () => Promise.resolve({ names: new Set(['port']), encryptedFiles }),
      ...(vaultFileVars ? { vaultFileVars } : {}),
    } as never)

  const vars = { port: 80, api_token: 'in-the-clear', ansible_host: 'x', locked: '$REDACTED$' }

  it('holds back what no file explains, until it is asked for', async () => {
    const service = stub({ ...vars }, 1)
    const result = await service.host('web-1')
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(JSON.stringify(result)).not.toContain('in-the-clear')
    expect(result.live.vars['api_token']).toEqual({ __playwerk_hidden: true })
    // What a file explains, Ansible's own variables and what Ansible hides itself stay as they are.
    expect(result.live.vars['port']).toBe(80)
    expect(result.live.vars['ansible_host']).toBe('x')
    expect(result.live.vars['locked']).toBe('$REDACTED$')
    expect(service.reveal('web-1', 'api_token')).toEqual({ status: 'ok', text: 'in-the-clear' })
    expect(service.reveal('web-1', 'port')).toEqual({ status: 'gone' })
    expect(service.reveal('other', 'api_token')).toEqual({ status: 'gone' })
  })

  it('takes a value Ansible hides from the encrypted file, held back until it is asked for', async () => {
    const service = stub({ ...vars }, 1, () => Promise.resolve({ locked: 's3cret', other: 'x' }))
    const result = await service.host('web-1')
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(JSON.stringify(result)).not.toContain('s3cret')
    expect(result.live.vars['locked']).toEqual({ __playwerk_hidden: true })
    expect(service.reveal('web-1', 'locked')).toEqual({ status: 'ok', text: 's3cret' })
  })

  it('leaves a hidden value hidden when the file cannot be read or does not name it', async () => {
    for (const read of [() => Promise.resolve(undefined), () => Promise.reject(new Error('x'))]) {
      const result = await stub({ ...vars }, 1, read).host('web-1')
      expect(result.status === 'ok' && result.live.vars['locked']).toBe('$REDACTED$')
    }
  })

  it('shows everything as it is when no file is encrypted', async () => {
    const result = await stub({ ...vars }, 0).host('web-1')
    expect(result.status === 'ok' && result.live.vars['api_token']).toBe('in-the-clear')
  })
})

describe('facts of a host that failed', () => {
  it('are no facts: a failed answer still prints the interpreter it looked for, and is not kept', async () => {
    const cache = await mkdtemp(join(tmpdir(), 'playwerk-failed-facts-'))
    const stdout = `nopy | FAILED! => {\n    "ansible_facts": {\n        "discovered_interpreter_python": "/usr/bin/python3"\n    },\n    "msg": "The module interpreter '/usr/bin/python3' was not found."\n}\n`
    const service = new LiveService({
      getRoot: () => Promise.resolve('/p'),
      inventory: { sources: () => Promise.resolve({ sources: ['inv'], preferred: 'inv' }) },
      controller: () =>
        Promise.resolve({
          run: () => Promise.resolve({ exitCode: 2, stdout, stderr: '' }),
        } as never),
      locateTool: () => Promise.resolve('/bin/ansible'),
      toolEnv: () => Promise.resolve({}),
      vaultSession: () => Promise.resolve(undefined),
      cacheDir: () => cache,
    } as never)
    const result = await service.facts('nopy')
    expect(result.status).toBe('failed')
    expect(JSON.stringify(result)).toContain('interpreter')
    // Nothing was cached: the next ask runs again instead of answering from a file.
    expect(await readdir(cache).catch(() => [])).toEqual([])
  })
})

describe('reading the output of the generated play', () => {
  it('finds the variables in the default callback output', async () => {
    const { parsePlayDump } = await import('../../src/main/live/service')
    const out = `PLAY [web-1] ***\n\nTASK [playwerk-dump] ***\nok: [web-1] => {\n    "vars": {\n        "a": 1,\n        "nested": {\n            "b": "x"\n        }\n    }\n}\n\nPLAY RECAP ***\nweb-1 : ok=1\n`
    expect(parsePlayDump(out, 'web-1')).toEqual({ a: 1, nested: { b: 'x' } })
    expect(parsePlayDump(out, 'other')).toBeUndefined()
    expect(parsePlayDump('nothing', 'web-1')).toBeUndefined()
  })
})
