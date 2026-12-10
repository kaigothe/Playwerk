import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { RunEvent } from '../../src/shared/run'
import { LocalController } from '../../src/main/bridge/local-controller'
import { RunService } from '../../src/main/run/service'
import { SecretsInputError, SecretsService } from '../../src/main/secrets/service'
import { SecretStore, type SafeStorage } from '../../src/main/vault/secret-store'
import { VaultService } from '../../src/main/vault/service'
import { hasCommand, isCI, repoRoot } from './helpers'

const available = (await hasCommand('ansible-vault')) && (await hasCommand('ansible-playbook'))
const env = process.env as Record<string, string>
const controller = new LocalController(env)
const noKeychain: SafeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: () => Buffer.alloc(0),
  decryptString: () => '',
}

// Assembled from parts: this file is not a finding, and no push scanner takes it for a real key.
const awsKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('')
const privateKey = `-----BEGIN ${'RSA PRIVATE KEY'}-----`
const vaultPassword = 'scanner-test-password'

describe.skipIf(!available && !isCI)('secret scanner with the vault', () => {
  let root: string
  let vault: VaultService
  let secrets: SecretsService

  async function makeProject() {
    root = await mkdtemp(join(tmpdir(), 'playwerk-secrets-'))
    await mkdir(join(root, 'group_vars'), { recursive: true })
    await mkdir(join(root, '.git'), { recursive: true })
    await writeFile(join(root, 'ansible.cfg'), '[defaults]\nhost_key_checking = False\n')
    await writeFile(
      join(root, 'group_vars/all.yml'),
      [
        'app_name: demo',
        'db_password: hunter2hunter',
        "api_key: \"{{ lookup('env', 'API_KEY') }}\"",
        `aws_id: ${awsKey}`,
        'ports:',
        '  - web_secret: s3cr3t-value-here',
        '',
      ].join('\n'),
    )
    await writeFile(join(root, 'deploy.key'), `${privateKey}\nabc\n`)
    await writeFile(
      join(root, 'image.bin'),
      Buffer.from([0, 1, 2, 3, ...Buffer.from('db_password: hunter2hunter')]),
    )
    await writeFile(join(root, '.git/config'), 'token: gitconfigsecret\n')
    await writeFile(
      join(root, 'playbooks.yml'),
      [
        '- hosts: localhost',
        '  connection: local',
        '  gather_facts: false',
        '  tasks:',
        '    - name: The password arrives as it was written',
        '      ansible.builtin.assert:',
        '        that: db_password == "hunter2hunter"',
        '',
      ].join('\n'),
    )
    const store = new SecretStore(join(root, '..', `s-${Date.now()}.json`), noKeychain)
    await store.set(root, 'default', vaultPassword, false)
    vault = new VaultService({
      getRoot: () => Promise.resolve(root),
      projectVaultIds: () => Promise.resolve([]),
      store,
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      clientProgram: join(repoRoot, 'resources/ansible/vault-client.py'),
    })
    secrets = new SecretsService({ getRoot: () => Promise.resolve(root), vault })
  }

  beforeEach(makeProject)

  const scan = async (path?: string) => {
    const result = await secrets.scan(path)
    if (result.status !== 'ok') throw new Error(JSON.stringify(result))
    return result
  }

  it('finds the secrets of a project, in the files that are text, with place and masked preview', async () => {
    const { findings, incomplete } = await scan()
    const list = findings.map((f) => `${f.path}:${f.line}:${f.rule}`)
    expect(list).toEqual([
      'deploy.key:1:private-key',
      'group_vars/all.yml:2:ansible-secret-variable',
      'group_vars/all.yml:4:aws-access-key',
      'group_vars/all.yml:6:ansible-secret-variable',
    ])
    expect(incomplete).toBe(false)
    expect(JSON.stringify(findings)).not.toContain('hunter2hunter')
    expect(JSON.stringify(findings)).not.toContain(awsKey)
    // Not looked at: the binary file and the Git folder.
  })

  it('scans one file, as it is when it is saved', async () => {
    const { findings } = await scan('group_vars/all.yml')
    expect(findings.map((f) => f.line)).toEqual([2, 4, 6])
    expect((await scan('app.yml')).findings).toEqual([]) // a file that is not there
    await expect(secrets.scan('../outside')).rejects.toBeInstanceOf(SecretsInputError)
  })

  it('leaves out what an exception with a reason covers, and says how many', async () => {
    await secrets.ignore('deploy.key', 'private-key', 'a key for the test machine, not a real one')
    const text = await readFile(join(root, '.playwerk/secrets-ignore'), 'utf8')
    expect(text).toBe('deploy.key  private-key  a key for the test machine, not a real one\n')
    const { findings, excepted } = await scan()
    expect(findings.map((f) => f.rule)).not.toContain('private-key')
    expect(excepted).toBe(1)

    await expect(secrets.ignore('deploy.key', 'private-key', ' ')).rejects.toThrow(/reason/)
    await expect(secrets.ignore('deploy.key', 'nope', 'reason here')).rejects.toThrow(/rule/)
    // A second exception goes on its own line.
    await secrets.ignore('group_vars/all.yml', '*', 'demo data')
    expect(
      (await readFile(join(root, '.playwerk/secrets-ignore'), 'utf8')).split('\n'),
    ).toHaveLength(3)
  })

  it('reports a broken line of the exceptions file, and still scans', async () => {
    await mkdir(join(root, '.playwerk'))
    await writeFile(join(root, '.playwerk/secrets-ignore'), 'deploy.key jwt\n')
    const result = await scan()
    expect(result.problems).toEqual([{ line: 1, message: expect.any(String) }])
    expect(result.findings.length).toBeGreaterThan(0)
  })

  it('encrypts the value in place; the file still reads as a playbook variable and the run works with it', async () => {
    const before = await scan('group_vars/all.yml')
    const target = before.findings.find((f) => f.variable === 'db_password')!
    const result = await secrets.encrypt('group_vars/all.yml', target.line)
    expect(result).toEqual({ status: 'ok', variable: 'db_password', vaultId: 'default' })

    const text = await readFile(join(root, 'group_vars/all.yml'), 'utf8')
    expect(text).toContain('db_password: !vault |')
    expect(text).not.toContain('hunter2hunter')
    // The other lines are as they were.
    expect(text).toContain('app_name: demo\n')
    expect(text).toContain(`aws_id: ${awsKey}`)
    // Scanning again: that finding is gone, the others remain.
    expect((await scan('group_vars/all.yml')).findings.map((f) => f.variable ?? f.rule)).toEqual([
      'aws-access-key',
      'web_secret',
    ])

    // A playbook reads the value as it was written.
    const events: RunEvent[] = []
    const run = new RunService({
      getRoot: () => Promise.resolve(root),
      defaultInventory: () => Promise.resolve(undefined),
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vault,
      callbackPluginsDir: join(repoRoot, 'resources/ansible/callback_plugins'),
    })
    await run.start(
      {
        playbook: 'playbooks.yml',
        // `group_vars` is next to the playbook here: it is found through the inventory directory.
        source: undefined,
        tags: [],
        skipTags: [],
        mode: 'run',
        diff: false,
        become: false,
        extraVars: {},
        verbosity: 0,
      },
      (event) => events.push(event),
    )
    expect(events.at(-1)).toMatchObject({ type: 'finished', exitCode: 0 })
  }, 120_000)

  it('encrypts a value in a list item and keeps its indentation', async () => {
    const found = (await scan('group_vars/all.yml')).findings.find(
      (f) => f.variable === 'web_secret',
    )!
    expect((await secrets.encrypt('group_vars/all.yml', found.line)).status).toBe('ok')
    const lines = (await readFile(join(root, 'group_vars/all.yml'), 'utf8')).split('\n')
    const start = lines.findIndex((line) => line.includes('web_secret: !vault |'))
    expect(lines[start]).toMatch(/^ {2}- web_secret: !vault \|$/)
    // The encrypted text lines are indented below the key, not under the dash.
    expect(lines[start + 1]).toMatch(/^ {4,}\$ANSIBLE_VAULT;/)
  })

  it('says the vault must be unlocked first, and does not touch the file', async () => {
    const locked = new SecretsService({
      getRoot: () => Promise.resolve(root),
      vault: {
        status: () =>
          Promise.resolve({
            ids: [{ id: 'dev', unlocked: false, stored: false, declared: false, files: 0 }],
            storage: 'keychain',
          }),
        encryptValue: () => Promise.reject(new Error('no')),
      },
    })
    const before = await readFile(join(root, 'group_vars/all.yml'), 'utf8')
    expect(await locked.encrypt('group_vars/all.yml', 2)).toEqual({ status: 'locked', id: 'dev' })
    expect(await readFile(join(root, 'group_vars/all.yml'), 'utf8')).toBe(before)
  })

  it('does not change a file that is not what the scan saw', async () => {
    // Line 1 holds `app_name: demo`: no finding there.
    expect(await secrets.encrypt('group_vars/all.yml', 1)).toEqual({ status: 'changed' })
    expect(await secrets.encrypt('group_vars/nothing.yml', 2)).toEqual({ status: 'changed' })
    await expect(secrets.encrypt('../x', 1)).rejects.toBeInstanceOf(SecretsInputError)
  })
})
