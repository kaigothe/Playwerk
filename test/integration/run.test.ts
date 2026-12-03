import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { RunEvent, RunOptions } from '../../src/shared/run'
import { LocalController } from '../../src/main/bridge/local-controller'
import { RunService } from '../../src/main/run/service'
import { SecretStore } from '../../src/main/vault/secret-store'
import { VaultService } from '../../src/main/vault/service'
import { fixtureProject, hasCommand, isCI, repoRoot } from './helpers'

const available = await hasCommand('ansible-playbook')
const env = process.env as Record<string, string>
const controller = new LocalController(env)

const options = (over: Partial<RunOptions>): RunOptions => ({
  playbook: 'playbooks/events.yml',
  tags: [],
  skipTags: [],
  mode: 'run',
  diff: false,
  become: false,
  extraVars: {},
  verbosity: 0,
  ...over,
})

describe.skipIf(!available && !isCI)('running a playbook', () => {
  let root: string
  let notified: Array<{ title: string; body: string }>
  let service: RunService

  beforeAll(async () => {
    root = join(await mkdtemp(join(tmpdir(), 'playwerk-run-')), 'project')
    await cp(fixtureProject, root, { recursive: true })
  })

  const make = () => {
    notified = []
    service = new RunService({
      getRoot: () => Promise.resolve(root),
      defaultInventory: () => Promise.resolve('inventory/hosts.yml'),
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vault: { session: () => Promise.resolve(undefined) },
      callbackPluginsDir: join(repoRoot, 'resources/ansible/callback_plugins'),
      notify: (summary) => notified.push(summary),
    })
    return service
  }

  async function run(
    over: Partial<RunOptions>,
    signal?: AbortSignal,
    onEvent?: (e: RunEvent) => void,
  ) {
    const events: RunEvent[] = []
    await make().start(
      options(over),
      (event) => {
        events.push(event)
        onEvent?.(event)
      },
      signal,
    )
    return events
  }

  it('check mode shows what would change, with a diff, and changes nothing; the run then does it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-run-target-'))
    const target = join(dir, 'target.txt')
    const extraVars = { playwerk_target: target }

    const check = await run({ mode: 'check', extraVars })
    const diffs = check.flatMap((event) =>
      event.type === 'ansible' && event.event.type === 'diff' ? [event.event] : [],
    )
    expect(diffs.length).toBeGreaterThan(0)
    expect(JSON.stringify(diffs)).toContain('hello from playwerk')
    expect(check.at(-1)).toMatchObject({ type: 'finished', exitCode: 0, aborted: false })
    await expect(stat(target)).rejects.toThrow() // nothing was written

    const real = await run({ mode: 'run', extraVars })
    expect(real.at(-1)).toMatchObject({ type: 'finished', exitCode: 0 })
    expect(await readFile(target, 'utf8')).toBe('hello from playwerk\n')
    expect(notified).toHaveLength(1)
    expect(notified[0]!.body).toContain('events.yml')
  }, 180_000)

  it('reports a starting and a finishing event around the playbook events, with host stats at the end', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-run-target-'))
    const events = await run({ extraVars: { playwerk_target: join(dir, 'x') } })
    expect(events[0]).toMatchObject({ type: 'started' })
    const types = events.flatMap((event) => (event.type === 'ansible' ? [event.event.type] : []))
    expect(types).toContain('task-start')
    expect(types).toContain('host-result')
    expect(types.at(-1)).toBe('stats')
    expect(events.at(-1)).toMatchObject({ type: 'finished' })
  }, 120_000)

  it('does not show a no_log result', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-run-target-'))
    const events = await run({ extraVars: { playwerk_target: join(dir, 'x') } })
    expect(JSON.stringify(events)).not.toContain('top-secret-value')
  }, 120_000)

  it('reports a failing playbook through the exit code', async () => {
    const events = await run({ playbook: 'playbooks/events.yml' }) // playwerk_target is missing: the copy fails
    expect(events.at(-1)).toMatchObject({ type: 'finished', exitCode: 2 })
    expect(notified[0]!.title).toMatch(/failed/)
  }, 120_000)

  it('lists the tags of a playbook', async () => {
    const result = await make().listTags('playbooks/site.yml', undefined)
    expect(result.status).toBe('ok')
  }, 60_000)

  it('stops a long task when cancelled, and leaves no process of it behind', async () => {
    const abort = new AbortController()
    const events = await run({ playbook: 'playbooks/langsam.yml' }, abort.signal, (event) => {
      if (event.type === 'ansible' && event.event.type === 'task-start') {
        // The task has started: give it a moment to start `sleep`, then cancel.
        setTimeout(() => abort.abort(), 1500)
      }
    })
    expect(events.at(-1)).toMatchObject({ type: 'finished', aborted: true })
    expect(notified).toEqual([]) // nobody is told about a run they cancelled themselves
    // `sleep 61` is unique to this playbook. Look for up to 10 s (the process tree is stopped politely, then hard).
    let left = 'x'
    const started = Date.now()
    while (left.trim() !== '' && Date.now() - started < 10_000) {
      await new Promise((resolve) => setTimeout(resolve, 250))
      try {
        left = execFileSync('pgrep', ['-f', 'sleep 61'], { encoding: 'utf8' })
      } catch {
        // pgrep exits 1 when nothing matches: that is what we want.
        left = ''
      }
    }
    expect(left.trim()).toBe('')
  }, 120_000)

  it('refuses a second run at the same time, and bad input before anything starts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-run-target-'))
    const abort = new AbortController()
    const first = make()
    const events: RunEvent[] = []
    const running = first.start(
      options({ playbook: 'playbooks/langsam.yml' }),
      (event) => {
        events.push(event)
        if (event.type === 'started') setTimeout(() => abort.abort(), 4000)
      },
      abort.signal,
    )
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const second: RunEvent[] = []
    await first.start(options({ extraVars: { playwerk_target: join(dir, 'y') } }), (e) =>
      second.push(e),
    )
    expect(second).toEqual([{ type: 'error', reason: 'busy', message: expect.any(String) }])
    await running

    await expect(make().start(options({ limit: '-m shell' }), () => undefined)).rejects.toThrow(
      /limit/,
    )
    await expect(make().start(options({ playbook: '../x.yml' }), () => undefined)).rejects.toThrow(
      /inside the project/,
    )
  }, 120_000)

  it('runs a playbook that needs the vault, with a password that is unlocked in the app', async () => {
    const password = (await readFile(join(fixtureProject, '.vault-pass-test'), 'utf8')).trim()
    const store = new SecretStore(join(root, '..', 'secrets.json'), {
      isEncryptionAvailable: () => false,
      encryptString: () => Buffer.alloc(0),
      decryptString: () => '',
    })
    await store.set(root, 'default', password, false)
    const vault = new VaultService({
      getRoot: () => Promise.resolve(root),
      projectVaultIds: () => Promise.resolve([]),
      store,
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      clientProgram: join(repoRoot, 'resources/ansible/vault-client.py'),
    })
    const withVault = new RunService({
      getRoot: () => Promise.resolve(root),
      defaultInventory: () => Promise.resolve('inventory/hosts.yml'),
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vault,
      callbackPluginsDir: join(repoRoot, 'resources/ansible/callback_plugins'),
    })
    const events: RunEvent[] = []
    await withVault.start(options({ playbook: 'playbooks/vault-demo.yml' }), (event) =>
      events.push(event),
    )
    expect(events.at(-1)).toMatchObject({ type: 'finished', exitCode: 0 })
  }, 120_000)

  it('says which hosts a run would touch, with the limit applied, and runs nothing', async () => {
    const all = await make().listHosts(options({ playbook: 'playbooks/site.yml', limit: 'dev' }))
    if (all.status !== 'ok') throw new Error(JSON.stringify(all))
    expect(all.hosts.sort()).toEqual(['dev-db-01', 'dev-web-01'])
    const one = await make().listHosts(
      options({ playbook: 'playbooks/site.yml', limit: 'dev-web-01' }),
    )
    expect(one).toEqual({ status: 'ok', hosts: ['dev-web-01'] })
  }, 120_000)

  it('has a fingerprint of the files that changes when a file does', async () => {
    const before = await make().fingerprint()
    expect(before.value).toMatch(/^[0-9a-f]{32}$/)
    expect(await make().fingerprint()).toEqual(before)
    await writeFile(
      join(root, 'README.md'),
      `${await readFile(join(root, 'README.md'), 'utf8')}\nmore\n`,
    )
    expect((await make().fingerprint()).value).not.toBe(before.value)
  })
})
