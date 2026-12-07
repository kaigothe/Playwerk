import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { RunEvent, RunOptions } from '../../src/shared/run'
import { compareRuns } from '../../src/shared/history-compare'
import { LocalController } from '../../src/main/bridge/local-controller'
import { openDatabase } from '../../src/main/db/database'
import { readGitCommit } from '../../src/main/git/commit'
import { HistoryService } from '../../src/main/history/service'
import { RunService } from '../../src/main/run/service'
import { SecretStore } from '../../src/main/vault/secret-store'
import { VaultService } from '../../src/main/vault/service'
import { git } from './git-helpers'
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

describe.skipIf(!available && !isCI)('the run history of real runs', () => {
  let root: string
  let dbFile: string
  let history: HistoryService
  let db: ReturnType<typeof openDatabase>['db']
  let vault: VaultService

  beforeAll(async () => {
    const base = await mkdtemp(join(tmpdir(), 'playwerk-history-'))
    root = join(base, 'project')
    await cp(fixtureProject, root, { recursive: true })
    await git(root, 'init', '-q')
    await git(root, 'add', '-A')
    await git(root, 'commit', '-q', '-m', 'start')
    dbFile = join(base, 'playwerk.db')
    db = openDatabase(dbFile).db
    history = new HistoryService({
      db: () => db,
      project: () => Promise.resolve('p'),
      retentionDays: () => Promise.resolve(90),
    })
    const password = (await readFile(join(fixtureProject, '.vault-pass-test'), 'utf8')).trim()
    const store = new SecretStore(join(base, 'secrets.json'), {
      isEncryptionAvailable: () => false,
      encryptString: () => Buffer.alloc(0),
      decryptString: () => '',
    })
    await store.set(root, 'default', password, false)
    vault = new VaultService({
      getRoot: () => Promise.resolve(root),
      projectVaultIds: () => Promise.resolve([]),
      store,
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      clientProgram: join(repoRoot, 'resources/ansible/vault-client.py'),
    })
  })

  const service = () =>
    new RunService({
      getRoot: () => Promise.resolve(root),
      defaultInventory: () => Promise.resolve('inventory/hosts.yml'),
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vault,
      callbackPluginsDir: join(repoRoot, 'resources/ansible/callback_plugins'),
      history: (opts, startedAt, info, kind) => history.begin(opts, startedAt, info, kind),
      gitCommit: (folder) => readGitCommit(controller, folder),
    })

  async function run(over: Partial<RunOptions>): Promise<RunEvent[]> {
    const events: RunEvent[] = []
    await service().start(options(over), (event) => events.push(event))
    return events
  }

  it('keeps a run with all its events and the right git commit', async () => {
    const commit = (await git(root, 'rev-parse', 'HEAD')).trim()
    const target = join(root, '..', 'target.txt')
    const events = await run({ extraVars: { playwerk_target: target } })
    expect(events.at(-1)).toMatchObject({ type: 'finished', exitCode: 0 })

    const { runs } = await history.list({ playbook: 'playbooks/events.yml' })
    expect(runs).toHaveLength(1)
    const record = runs[0]!
    expect(record).toMatchObject({
      outcome: 'ok',
      mode: 'run',
      gitCommit: commit,
      gitDirty: false,
      extraVarNames: ['playwerk_target'],
      hosts: ['localhost'],
    })
    const detail = await history.detail(record.id)
    if (detail.status !== 'ok') throw new Error('gone')
    // What the window saw is what the history has (the first and the last event included).
    expect(detail.events.filter((e) => e.type === 'ansible')).toEqual(
      events.filter((e) => e.type === 'ansible'),
    )
    expect(detail.events[0]).toMatchObject({ type: 'started' })
    expect(detail.events.at(-1)).toMatchObject({ type: 'finished', exitCode: 0 })
  }, 120_000)

  it('notes uncommitted changes', async () => {
    await writeFile(join(root, 'README.md'), 'changed\n')
    await run({ extraVars: { playwerk_target: join(root, '..', 'target.txt') } })
    const { runs } = await history.list({})
    expect(runs[0]!.gitDirty).toBe(true)
    await git(root, 'checkout', '--', 'README.md')
  }, 120_000)

  it('finds a failed run by host and outcome, and compares it with a good one', async () => {
    // Same playbook, the second time with the target in a folder that does not exist: the copy fails.
    await run({ extraVars: { playwerk_target: join(root, '..', 'no-such-dir', 'x.txt') } })
    const failed = await history.list({ outcome: 'failed', host: 'localhost' })
    expect(failed.runs).toHaveLength(1)
    const good = (await history.list({ outcome: 'ok' })).runs[0]!
    const a = await history.detail(good.id)
    const b = await history.detail(failed.runs[0]!.id)
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('gone')
    const differences = compareRuns(a.events, b.events)
    expect(differences.some((d) => d.task === 'Write a file' && d.b === 'failed')).toBe(true)
  }, 120_000)

  it('stores neither no_log contents, nor the values of extra variables, nor vault values', async () => {
    const secretExtra = 'extra-var-value-do-not-store'
    await run({
      extraVars: { playwerk_target: join(root, '..', 'target.txt'), my_note: secretExtra },
    })
    // A run that uses the vault (unlocked in the app) and prints nothing of it.
    const vaultEvents = await run({ playbook: 'playbooks/vault-demo.yml' })
    expect(vaultEvents.at(-1)).toMatchObject({ type: 'finished', exitCode: 0 })

    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const bytes = (await readFile(dbFile)).toString('latin1')
    const wal = await readFile(`${dbFile}-wal`).catch(() => Buffer.alloc(0))
    const everything = bytes + wal.toString('latin1')
    expect(everything).toContain('Hidden secret') // the task is in the history ...
    expect(everything).not.toContain('top-secret-value') // ... what it said is not
    expect(everything).not.toContain(secretExtra)
    expect(everything).toContain('my_note') // only the name
    for (const value of [
      'test-api-token',
      await readFile(join(fixtureProject, '.vault-pass-test'), 'utf8'),
    ])
      expect(everything).not.toContain(value.trim())
  }, 180_000)
})
