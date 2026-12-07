import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { HostTestResult } from '../../src/shared/inventory'
import type { RunEvent } from '../../src/shared/run'
import type { TerminalEvent } from '../../src/shared/terminal'
import { openDatabase } from '../../src/main/db/database'
import { MonitorService } from '../../src/main/monitor/service'
import { DEFAULT_ALERT_LIMITS } from '../../src/shared/monitor'
import { SYSTEM_SAMPLE_COMMAND, parseSystemSample } from '../../src/shared/system-info'
import { TerminalService } from '../../src/main/ssh/terminal-service'
import { LiveService } from '../../src/main/live/service'
import { TemplateService } from '../../src/main/template/service'
import { RunService } from '../../src/main/run/service'
import { DriftService } from '../../src/main/drift/service'
import { HistoryService } from '../../src/main/history/service'
import { LocalController } from '../../src/main/bridge/local-controller'
import { testConnection } from '../../src/main/inventory/connection-test'
import { execFileAsync, repoRoot } from './helpers'

const inventory = resolve(repoRoot, 'test/hosts/inventory.yml')

/** Needs the Docker test hosts: `npm run test:hosts:up`, then `PLAYWERK_TEST_HOSTS=1 npm test`. */
describe.runIf(process.env['PLAYWERK_TEST_HOSTS'] === '1')('SSH test hosts', () => {
  it('reaches every host with Python', async () => {
    const { stdout } = await execFileAsync('ansible', [
      '-i',
      inventory,
      'with_python',
      '-m',
      'ping',
    ])
    expect(stdout).toMatch(/th-debian \| SUCCESS/)
    expect(stdout).toMatch(/th-rocky \| SUCCESS/)
  })

  it('reports a missing Python interpreter', async () => {
    const result = await execFileAsync('ansible', [
      '-i',
      inventory,
      'without_python',
      '-m',
      'ping',
    ]).catch((error: { stdout: string; code: number }) => error)

    expect(result).toHaveProperty('code')
    expect((result as { stdout: string }).stdout).toMatch(/th-nopython \| FAILED/)
    expect((result as { stdout: string }).stdout.toLowerCase()).toContain('python')
  })

  it('has zsh installed on every host with Python', async () => {
    const { stdout } = await execFileAsync('ansible', [
      '-i',
      inventory,
      'with_python',
      '-m',
      'ansible.builtin.command',
      '-a',
      'zsh --version',
    ])
    expect(stdout.match(/zsh \d/g)).toHaveLength(2)
  })

  it('the connection test tells reachable hosts, a host without Python and a closed port apart', async () => {
    const env = process.env as Record<string, string>
    const controller = new LocalController(env)
    const results = new Map<string, HostTestResult>()
    await testConnection(
      {
        getRoot: () => Promise.resolve(repoRoot),
        controller: () => Promise.resolve(controller),
        locateTool: (tool) => controller.which(tool),
        toolEnv: () => Promise.resolve(env),
        vault: { session: () => Promise.resolve(undefined) },
        callbackPluginsDir: resolve(repoRoot, 'resources/ansible/callback_plugins'),
      },
      'test/hosts/inventory.yml',
      'all',
      (event) => {
        if (event.type === 'result') results.set(event.result.host, event.result)
      },
    )
    expect(results.get('th-debian')).toEqual({ host: 'th-debian', outcome: 'reachable' })
    expect(results.get('th-rocky')).toEqual({ host: 'th-rocky', outcome: 'reachable' })
    expect(results.get('th-nopython')).toMatchObject({ outcome: 'failed', reason: 'no-python' })

    // A port where nothing listens: the same inventory with a wrong port for one host.
    const closed = new Map<string, HostTestResult>()
    await testConnection(
      {
        getRoot: () => Promise.resolve(repoRoot),
        controller: () => Promise.resolve(controller),
        locateTool: (tool) => controller.which(tool),
        toolEnv: () => Promise.resolve({ ...env, ANSIBLE_SSH_ARGS: '' }),
        vault: { session: () => Promise.resolve(undefined) },
        callbackPluginsDir: resolve(repoRoot, 'resources/ansible/callback_plugins'),
      },
      'test/hosts/closed-port.yml',
      'all',
      (event) => {
        if (event.type === 'result') closed.set(event.result.host, event.result)
      },
    )
    expect(closed.get('th-closed')).toMatchObject({ outcome: 'failed', reason: 'refused' })
  }, 180_000)

  it('runs a playbook on the hosts: a check changes nothing there, the run writes the file', async () => {
    const env = process.env as Record<string, string>
    const controller = new LocalController(env)
    const service = new RunService({
      getRoot: () => Promise.resolve(repoRoot),
      defaultInventory: () => Promise.resolve('test/hosts/inventory.yml'),
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vault: { session: () => Promise.resolve(undefined) },
      callbackPluginsDir: resolve(repoRoot, 'resources/ansible/callback_plugins'),
    })
    const play = async (mode: 'check' | 'run') => {
      const events: RunEvent[] = []
      await service.start(
        {
          playbook: 'test/hosts/run.yml',
          tags: [],
          skipTags: [],
          mode,
          diff: true,
          become: false,
          extraVars: {},
          verbosity: 0,
        },
        (event) => events.push(event),
      )
      return events
    }
    const exists = () =>
      execFileAsync('ansible', [
        '-i',
        inventory,
        'th-debian',
        '-m',
        'ansible.builtin.stat',
        '-a',
        'path=/tmp/playwerk-run-test.txt',
      ]).then(({ stdout }) => /"exists": true/.test(stdout))

    const check = await play('check')
    expect(check.at(-1)).toMatchObject({ type: 'finished', exitCode: 0 })
    expect(await exists()).toBe(false)

    const real = await play('run')
    expect(real.at(-1)).toMatchObject({ type: 'finished', exitCode: 0 })
    const changed = real.flatMap((event) =>
      event.type === 'ansible' &&
      event.event.type === 'host-result' &&
      event.event.status === 'changed'
        ? [event.event.host]
        : [],
    )
    expect(changed.sort()).toEqual(['th-debian', 'th-rocky'])
    expect(await exists()).toBe(true)
  }, 180_000)

  it('loads the facts of real hosts over SSH, tells a host without Python, and caches them', async () => {
    const env = process.env as Record<string, string>
    const controller = new LocalController(env)
    const cache = await mkdtemp(join(tmpdir(), 'playwerk-facts-'))
    let clock = new Date('2026-12-05T10:00:00Z')
    const service = new LiveService({
      getRoot: () => Promise.resolve(repoRoot),
      inventory: {
        sources: () =>
          Promise.resolve({
            sources: ['test/hosts/inventory.yml'],
            preferred: 'test/hosts/inventory.yml',
          }),
      },
      controller: () => Promise.resolve(controller),
      locateTool: (tool: string) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vaultSession: () => Promise.resolve(undefined),
      cacheDir: () => cache,
      now: () => clock,
      // The minimal subset: what the hosts say about themselves, quickly.
      setupArgs: 'gather_subset=!all,!min,distribution',
    } as never)

    const debian = await service.facts('th-debian')
    expect(debian.status === 'ok' ? debian.facts['ansible_distribution'] : debian).toBe('Debian')
    const rocky = await service.facts('th-rocky')
    expect(rocky.status === 'ok' ? rocky.facts['ansible_distribution'] : rocky).toBe('Rocky')
    if (debian.status !== 'ok') return
    expect(debian.cached).toBe(false)
    expect(debian.collectedAt).toBe('2026-12-05T10:00:00.000Z')

    // Asked again an hour later: from the cache, with the time of the first collection.
    clock = new Date('2026-12-05T11:00:00Z')
    expect(await service.facts('th-debian')).toMatchObject({
      status: 'ok',
      cached: true,
      collectedAt: debian.collectedAt,
    })
    expect(await service.facts('th-debian', undefined, true)).toMatchObject({
      status: 'ok',
      cached: false,
      collectedAt: '2026-12-05T11:00:00.000Z',
    })

    // A host without Python gives no facts, and the answer says so instead of an empty list.
    const without = await service.facts('th-nopython')
    expect(without.status).not.toBe('ok')
    expect(JSON.stringify(without).toLowerCase()).toContain('python')
  }, 240_000)

  describe('system info over SSH', () => {
    const keyFile = resolve(repoRoot, 'test/hosts/.keys/id_ed25519')

    it.each([
      ['th-debian', 2221],
      ['th-rocky', 2222],
    ])(
      'reads load, memory, disks and uptime of %s',
      async (name, port) => {
        const dir = await mkdtemp(join(tmpdir(), 'playwerk-sys-'))
        const svc = new TerminalService({
          connectionVars: async () => ({
            status: 'ok' as const,
            vars: {
              ansible_host: '127.0.0.1',
              ansible_port: port,
              ansible_user: 'playwerk',
              ansible_ssh_private_key_file: keyFile,
            },
          }),
          ssh: { knownHostsFile: join(dir, 'known_hosts'), readSshConfig: async () => '' },
        })
        // The host is not known yet: with no terminal to ask, the first try says so.
        const first = await svc.exec(name, undefined, SYSTEM_SAMPLE_COMMAND)
        expect(first).toMatchObject({ status: 'error', code: 'host-key-rejected' })

        // Once the key is trusted (here: written to known_hosts by a terminal), it works.
        let answered = false
        const open = svc.open(
          name,
          undefined,
          { cols: 80, rows: 24 },
          (event) => {
            if (event.type === 'prompt') svc.answer(event.promptId, { accept: true })
            if (event.type === 'ready') answered = true
          },
          new AbortController().signal,
        )
        for (let i = 0; i < 100 && !answered; i++) await new Promise((r) => setTimeout(r, 100))
        expect(answered).toBe(true)

        const run = await svc.exec(name, undefined, SYSTEM_SAMPLE_COMMAND)
        expect(run.status).toBe('ok')
        const result = parseSystemSample(run.status === 'ok' ? run.stdout : '')
        expect(result.status).toBe('ok')
        if (result.status !== 'ok') return
        expect(result.sample.cpus).toBeGreaterThan(0)
        expect(result.sample.memory.totalKb).toBeGreaterThan(100_000)
        expect(result.sample.memory.availableKb).toBeGreaterThan(0)
        expect(result.sample.uptimeSeconds).toBeGreaterThan(0)
        expect(result.sample.disks.length).toBeGreaterThan(0)
        await svc.disconnect()
        await open
      },
      60_000,
    )
  })

  describe('load history over SSH', () => {
    it('measures a test host twice and keeps both readings as a series', async () => {
      const keyFile = resolve(repoRoot, 'test/hosts/.keys/id_ed25519')
      const dir = await mkdtemp(join(tmpdir(), 'playwerk-mon-'))
      const svc = new TerminalService({
        connectionVars: async () => ({
          status: 'ok' as const,
          vars: {
            ansible_host: '127.0.0.1',
            ansible_port: 2221,
            ansible_user: 'playwerk',
            ansible_ssh_private_key_file: keyFile,
          },
        }),
        ssh: {
          knownHostsFile: join(dir, 'known_hosts'),
          readSshConfig: async () => '',
          // The container's key is new every time: trust it for this test.
          confirmHostKey: async () => true,
        },
      })
      // Trust the key once, in a terminal, as a user would.
      let ready = false
      const abort = new AbortController()
      const open = svc.open(
        'th-debian',
        undefined,
        { cols: 80, rows: 24 },
        (event) => {
          if (event.type === 'prompt') svc.answer(event.promptId, { accept: true })
          if (event.type === 'ready') ready = true
        },
        abort.signal,
      )
      for (let i = 0; i < 100 && !ready; i++) await new Promise((r) => setTimeout(r, 100))
      expect(ready).toBe(true)

      const { db } = openDatabase(':memory:')
      let now = 1_700_000_000_000
      const monitor = new MonitorService({
        db: () => db,
        project: async () => ({ key: 'p', hosts: ['th-debian'] }),
        sample: async (host) => {
          const run = await svc.exec(host, undefined, SYSTEM_SAMPLE_COMMAND)
          return run.status === 'ok' ? parseSystemSample(run.stdout) : undefined
        },
        alertsEnabled: async () => false,
        alertLimits: async () => DEFAULT_ALERT_LIMITS,
        alert: () => undefined,
        now: () => now,
      })
      await monitor.tick()
      now += 5 * 60_000
      await monitor.tick()
      const series = await monitor.series('th-debian')
      expect(series.points).toHaveLength(2)
      for (const point of series.points) {
        expect(point.cpu).toBeGreaterThanOrEqual(0)
        expect(point.mem).toBeGreaterThan(0)
        expect(point.disk).toBeGreaterThan(0)
      }
      abort.abort()
      await svc.disconnect()
      await open
    }, 60_000)
  })

  describe('terminal over SSH', () => {
    const keyFile = resolve(repoRoot, 'test/hosts/.keys/id_ed25519')

    async function session(vars: Record<string, unknown>, size = { cols: 100, rows: 30 }) {
      const dir = await mkdtemp(join(tmpdir(), 'playwerk-term-'))
      const svc = new TerminalService({
        connectionVars: async () => ({
          status: 'ok' as const,
          vars: { ansible_user: 'playwerk', ansible_ssh_private_key_file: keyFile, ...vars },
        }),
        ssh: { knownHostsFile: join(dir, 'known_hosts'), readSshConfig: async () => '' },
      })
      let output = ''
      let id = ''
      let wizardAnswered = false
      const controller = new AbortController()
      const emit = (event: TerminalEvent) => {
        if (event.type === 'prompt') svc.answer(event.promptId, { accept: true })
        if (event.type === 'ready') id = event.id
        if (event.type === 'data') {
          output += event.data
          // A user without any zsh files gets zsh's set-up wizard: leave it (q = do nothing).
          if (/\(q\) {2}Quit and do nothing/.test(output) && !wizardAnswered) {
            wizardAnswered = true
            svc.write(id, 'q')
          }
        }
        if (event.type === 'error') output += `[error ${event.code}: ${event.message}]`
      }
      const done = svc.open('th', undefined, size, emit, controller.signal)
      const until = async (text: RegExp) => {
        for (let i = 0; i < 300; i++) {
          if (text.test(output)) return
          await new Promise((r) => setTimeout(r, 100))
        }
        throw new Error(`Not seen ${text}; output so far: ${output}`)
      }
      return {
        svc,
        controller,
        done,
        until,
        send: (data: string) => svc.write(id, data),
        resize: (c: number, r: number) => svc.resize(id, c, r),
      }
    }

    it('runs a command in zsh and passes the window size, also after a resize', async () => {
      const t = await session({ ansible_host: '127.0.0.1', ansible_port: 2221 })
      await t.until(/\$|%|#/)
      t.send('echo $ZSH_VERSION-marker; stty size\n')
      await t.until(/\d+\.\d+(\.\d+)?-marker/)
      await t.until(/30 100/)
      t.resize(80, 20)
      t.send('stty size\n')
      await t.until(/20 80/)
      t.controller.abort()
      await t.done
      await t.svc.disconnect()
    }, 60_000)

    it('reaches a host through a jump host (the other test host, by its compose name)', async () => {
      const t = await session({
        ansible_host: 'rocky',
        ansible_port: 22,
        ansible_ssh_common_args: '-J playwerk@127.0.0.1:2221',
        ansible_ssh_private_key_file: keyFile,
      })
      await t.until(/\$|%|#/)
      t.send('. /etc/os-release; echo "on $ID-marker"\n')
      await t.until(/on rocky-marker/)
      t.controller.abort()
      await t.done
      await t.svc.disconnect()
    }, 60_000)
  })
  describe('template preview', () => {
    it('shows the difference to the file on the server, and leaves the file as it is', async () => {
      const base = await mkdtemp(join(tmpdir(), 'playwerk-tpl-hosts-'))
      const root = join(base, 'project')
      await mkdir(join(root, 'inventory'), { recursive: true })
      await mkdir(join(root, 'templates'))
      await cp(inventory, join(root, 'inventory/hosts.yml'))
      await cp(resolve(repoRoot, 'test/hosts/.keys'), join(root, 'inventory/.keys'), {
        recursive: true,
      })
      await writeFile(
        join(root, 'templates/motd.j2'),
        'Welcome to {{ inventory_hostname }}\nline two\n',
      )

      const sources = { sources: ['inventory/hosts.yml'], preferred: 'inventory/hosts.yml' }
      const controller = new LocalController(process.env as Record<string, string>)
      const common = {
        getRoot: () => Promise.resolve(root),
        inventory: { sources: () => Promise.resolve(sources) },
        controller: () => Promise.resolve(controller),
        locateTool: (tool: string) => controller.which(tool),
        toolEnv: () => Promise.resolve(process.env as Record<string, string>),
        vaultSession: () => Promise.resolve(undefined),
      }
      const live = new LiveService({ ...common, cacheDir: () => join(base, 'cache') } as never)
      const service = new TemplateService({ ...common, live })
      const dest = '/tmp/playwerk-template-diff.txt'

      // A file on the server that differs from the template.
      await execFileAsync('ansible', [
        '-i',
        inventory,
        'th-debian',
        '-m',
        'ansible.builtin.copy',
        '-a',
        `content="Welcome to old\nline two\n" dest=${dest}`,
      ])
      const result = await service.diff({ path: 'templates/motd.j2', host: 'th-debian', dest })
      if (result.status !== 'ok') throw new Error(JSON.stringify(result))
      expect(result.changed).toBe(true)
      expect(result.diff).toContain('-Welcome to old')
      expect(result.diff).toContain('+Welcome to th-debian')

      // Nothing was changed on the server.
      const { stdout } = await execFileAsync('ansible', [
        '-i',
        inventory,
        'th-debian',
        '-m',
        'ansible.builtin.command',
        '-a',
        `cat ${dest}`,
      ])
      expect(stdout).toContain('Welcome to old')
      expect(stdout).not.toContain('th-debian\nline')

      // Rendered for the other server, the same template reads differently.
      const rendered = await service.render({ path: 'templates/motd.j2', host: 'th-rocky' })
      expect(rendered).toMatchObject({ status: 'ok', text: 'Welcome to th-rocky\nline two\n' })
    }, 180_000)
  })
  describe('drift detection', () => {
    it('finds a file changed by hand on a server, with the difference, and does not repair it', async () => {
      const base = await mkdtemp(join(tmpdir(), 'playwerk-drift-hosts-'))
      const root = join(base, 'project')
      await mkdir(join(root, 'inventory'), { recursive: true })
      await cp(inventory, join(root, 'inventory/hosts.yml'))
      await cp(resolve(repoRoot, 'test/hosts/.keys'), join(root, 'inventory/.keys'), {
        recursive: true,
      })
      const dest = '/tmp/playwerk-drift-test.txt'
      await writeFile(
        join(root, 'site.yml'),
        `- name: Keep the file
  hosts: th-debian
  gather_facts: false
  tasks:
    - name: Managed file
      ansible.builtin.copy:
        content: "as in the repository\\n"
        dest: ${dest}
        mode: "0644"
`,
      )
      const controller = new LocalController(process.env as Record<string, string>)
      const toolEnv = () => Promise.resolve(process.env as Record<string, string>)
      const { db } = openDatabase(':memory:')
      const history = new HistoryService({
        db: () => db,
        project: () => Promise.resolve('p'),
        retentionDays: () => Promise.resolve(90),
      })
      const runService = new RunService({
        getRoot: () => Promise.resolve(root),
        defaultInventory: () => Promise.resolve('inventory/hosts.yml'),
        controller: () => Promise.resolve(controller),
        locateTool: (tool) => controller.which(tool),
        toolEnv,
        vault: { session: () => Promise.resolve(undefined) },
        callbackPluginsDir: join(repoRoot, 'resources/ansible/callback_plugins'),
        history: (options, startedAt, git, kind) => history.begin(options, startedAt, git, kind),
      })
      const drift = new DriftService({
        project: () =>
          Promise.resolve({
            path: root,
            config: { checks: [{ playbook: 'site.yml', limit: 'th-debian' }], intervalMinutes: 60 },
          }),
        run: async (options) => {
          const events: RunEvent[] = []
          await runService.start(options, (event) => events.push(event), undefined, 'drift')
          return events
        },
        vaultLocked: () => Promise.resolve(false),
        history,
        notify: () => undefined,
      })
      const check = async () => {
        await drift.checkNow()
        await drift.idle()
        return (await drift.state()).checks[0]!
      }
      const onServer = async (content: string) =>
        execFileAsync('ansible', [
          '-i',
          inventory,
          'th-debian',
          '-m',
          'ansible.builtin.copy',
          '-a',
          `content="${content}" dest=${dest} mode=0644`,
        ])

      // The file is as the playbook wants it: no drift.
      await onServer('as in the repository\n')
      expect((await check()).status).toBe('ok')

      // Changed by hand on the server: the next check says so, with the difference.
      await onServer('changed by hand\n')
      const found = await check()
      expect(found.status).toBe('drift')
      const task = found.analysis!.hosts.find((host) => host.host === 'th-debian')!.tasks[0]!
      expect(task.task).toBe('Managed file')
      expect(task.diff).toContain('-changed by hand')
      expect(task.diff).toContain('+as in the repository')

      // The check changed nothing on the server.
      const { stdout } = await execFileAsync('ansible', [
        '-i',
        inventory,
        'th-debian',
        '-m',
        'ansible.builtin.command',
        '-a',
        `cat ${dest}`,
      ])
      expect(stdout).toContain('changed by hand')
    }, 240_000)
  })
})
