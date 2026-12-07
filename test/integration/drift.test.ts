import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RunEvent, RunOptions } from '../../src/shared/run'
import { LocalController } from '../../src/main/bridge/local-controller'
import { openDatabase } from '../../src/main/db/database'
import { DriftService } from '../../src/main/drift/service'
import { HistoryService } from '../../src/main/history/service'
import { RunService } from '../../src/main/run/service'
import { hasCommand, isCI, repoRoot } from './helpers'

const available = await hasCommand('ansible-playbook')
const env = process.env as Record<string, string>
const controller = new LocalController(env)

const PLAYBOOK = `- name: Keep the managed file
  hosts: localhost
  connection: local
  gather_facts: false
  tasks:
    - name: Managed file
      ansible.builtin.copy:
        content: "managed\\n"
        dest: "{{ playbook_dir }}/managed.txt"
        mode: "0644"

    - name: A probe that says changed every time
      ansible.builtin.command: "true"
      check_mode: false

    - name: A probe that tells the truth
      ansible.builtin.command: "true"
      changed_when: false
      check_mode: false
`

/** Wires the drift service to real Ansible and a real (in memory) history, as the app does. */
async function setup(vaultLocked = false) {
  const root = join(await mkdtemp(join(tmpdir(), 'playwerk-drift-')), 'project')
  await mkdir(join(root, 'inventory'), { recursive: true })
  await writeFile(join(root, 'inventory', 'hosts.yml'), 'all:\n  hosts:\n    localhost:\n')
  await writeFile(join(root, 'site.yml'), PLAYBOOK)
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
    toolEnv: () => Promise.resolve(env),
    vault: { session: () => Promise.resolve(undefined) },
    callbackPluginsDir: join(repoRoot, 'resources/ansible/callback_plugins'),
    history: (options, startedAt, git, kind) => history.begin(options, startedAt, git, kind),
  })
  const notes: string[] = []
  const drift = new DriftService({
    project: () =>
      Promise.resolve({
        path: root,
        config: { checks: [{ playbook: 'site.yml' }], intervalMinutes: 60 },
      }),
    run: async (options) => {
      const events: RunEvent[] = []
      await runService.start(options, (event) => events.push(event), undefined, 'drift')
      return events
    },
    vaultLocked: () => Promise.resolve(vaultLocked),
    history,
    notify: ({ body }) => notes.push(body),
  })
  const check = async () => {
    expect(await drift.checkNow()).toEqual({ status: 'started' })
    await drift.idle()
    return (await drift.state()).checks[0]!
  }
  const align = async () => {
    const options: RunOptions = {
      playbook: 'site.yml',
      tags: [],
      skipTags: [],
      mode: 'run',
      diff: false,
      become: false,
      extraVars: {},
      verbosity: 0,
    }
    await runService.start(options, () => undefined)
  }
  return { root, drift, history, check, align, notes }
}

describe.skipIf(!available && !isCI)('drift detection with real runs', () => {
  it('finds a missing file, is quiet after an aligning run, and finds a file changed by hand, with its diff', async () => {
    const { root, check, align } = await setup()

    // The file the playbook manages is not there: drift, with what the check would write.
    const first = await check()
    expect(first.status).toBe('drift')
    const host = first.analysis!.hosts.find((entry) => entry.host === 'localhost')!
    const managed = host.tasks.find((task) => task.task === 'Managed file')!
    expect(managed.diff).toContain('+managed')
    expect(managed.alwaysChanged).toBe(false)
    // A check changes nothing.
    await expect(readFile(join(root, 'managed.txt'), 'utf8')).rejects.toThrow()

    // The hint for tasks that say changed every time: command without changed_when, but not the honest one.
    const probe = host.tasks.find((task) => task.task.startsWith('A probe that says'))!
    expect(probe.alwaysChanged).toBe(true)
    expect(host.tasks.some((task) => task.task === 'A probe that tells the truth')).toBe(false)

    // Align (a real run), then the file is as it should be: no real drift left.
    await align()
    expect(await readFile(join(root, 'managed.txt'), 'utf8')).toBe('managed\n')
    const second = await check()
    expect(second.status).toBe('ok')
    expect(second.onlyAlwaysChanged).toBe(true)
    expect(second.analysis!.hosts[0]!.tasks.map((task) => task.task)).toEqual([
      'A probe that says changed every time',
    ])

    // Someone changes the file by hand: the next check finds it, with the difference.
    await writeFile(join(root, 'managed.txt'), 'tampered\n')
    const third = await check()
    expect(third.status).toBe('drift')
    const tampered = third.analysis!.hosts[0]!.tasks.find((task) => task.task === 'Managed file')!
    expect(tampered.diff).toContain('-tampered')
    expect(tampered.diff).toContain('+managed')
    // The check did not repair it.
    expect(await readFile(join(root, 'managed.txt'), 'utf8')).toBe('tampered\n')
  }, 240_000)

  it("keeps the checks in the history as drift, apart from the user's runs", async () => {
    const { check, history } = await setup()
    await check()
    const drift = await history.list({ kind: 'drift' })
    expect(drift.runs).toHaveLength(1)
    expect(drift.runs[0]).toMatchObject({ kind: 'drift', mode: 'check', diff: true })
    expect((await history.list({ kind: 'run' })).runs).toEqual([])
  }, 120_000)

  it('skips the check with a vault that is not unlocked, says so, and does not fail', async () => {
    const { drift, history } = await setup(true)
    expect(await drift.checkNow()).toEqual({ status: 'vault-locked' })
    expect((await drift.state()).checks[0]).toMatchObject({
      status: 'skipped',
      skipped: 'vault-locked',
    })
    await drift.tick()
    expect((await history.list({ kind: 'drift' })).runs).toEqual([])
  })
})
