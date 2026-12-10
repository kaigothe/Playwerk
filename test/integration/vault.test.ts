import { execFile, execSync, spawnSync } from 'node:child_process'
import { cp, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAnsible } from '../../src/main/bridge/ansible-runner'
import { LocalController } from '../../src/main/bridge/local-controller'
import { clearSecrets } from '../../src/main/log'
import { runAnsibleWithVault } from '../../src/main/vault/run'
import { SecretStore, type SafeStorage } from '../../src/main/vault/secret-store'
import { VaultInputError, VaultService, VaultToolError } from '../../src/main/vault/service'
import { ConflictError } from '../../src/main/workspace/files'
import { fixtureProject, hasCommand, isCI, repoRoot } from './helpers'

const run = promisify(execFile)
const toolsAvailable = (await hasCommand('ansible-vault')) && (await hasCommand('ansible-playbook'))
const clientProgram = resolve(repoRoot, 'resources/ansible/vault-client.py')
const pluginsDir = resolve(repoRoot, 'resources/ansible/callback_plugins')
const env = process.env as Record<string, string>
const controller = new LocalController(env)

/** A reversible stand-in for the keychain. */
const fakeSafeStorage: SafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(`ENC:${Buffer.from(plain).toString('hex')}`),
  decryptString: (encrypted) =>
    Buffer.from(encrypted.toString().replace('ENC:', ''), 'hex').toString(),
}

let password: string // the test password of the fixture, from its .vault-pass-test

describe.skipIf(!toolsAvailable && !isCI)('vault with ansible-vault', () => {
  let root: string
  let secrets: string
  /** Where the password channels of this test are made, so that other test files running at the same time do not show up in it. */
  let sessionTemp: string

  const makeService = (
    overrides: { locateTool?: (tool: string) => Promise<string | undefined> } = {},
  ) =>
    new VaultService({
      getRoot: () => Promise.resolve(root),
      projectVaultIds: () => Promise.resolve([]),
      store: new SecretStore(secrets, fakeSafeStorage),
      controller: () => Promise.resolve(controller),
      locateTool: overrides.locateTool ?? ((tool) => controller.which(tool)),
      toolEnv: () => Promise.resolve(env),
      clientProgram,
      tempDir: sessionTemp,
    })

  beforeAll(async () => {
    password = (await readFile(join(fixtureProject, '.vault-pass-test'), 'utf8')).trim()
  })

  beforeEach(async () => {
    clearSecrets()
    // A copy: these tests write to the vault file.
    root = join(await mkdtemp(join(tmpdir(), 'playwerk-vault-')), 'project')
    await cp(fixtureProject, root, { recursive: true })
    secrets = join(await mkdtemp(join(tmpdir(), 'playwerk-secrets-')), 'vault-secrets.json')
    sessionTemp = await mkdtemp(join(tmpdir(), 'playwerk-sessions-'))
  })

  const vaultFile = 'inventory/group_vars/prod/vault.yml'
  const view = async (file = vaultFile) =>
    (
      await run(
        'ansible-vault',
        ['view', '--vault-password-file', join(root, '.vault-pass-test'), file],
        {
          cwd: root,
          env,
        },
      )
    ).stdout

  describe('unlocking', () => {
    it('names the ID of the encrypted files of the project, with how many there are', async () => {
      const service = makeService()
      const before = (await service.status()).ids
      expect(before).toHaveLength(1)
      expect(before[0]).toMatchObject({
        id: 'default',
        unlocked: false,
        stored: false,
        declared: false,
      })
      expect(before[0]!.files).toBeGreaterThan(0)
      expect(await service.readFile(vaultFile)).toEqual({ status: 'locked', id: 'default' })
      expect((await service.status()).ids).toEqual(before)
    })

    it('refuses a wrong password and keeps nothing', async () => {
      const service = makeService()
      expect(await service.unlock('default', 'not-the-password', true)).toEqual({
        status: 'wrong-password',
      })
      expect((await service.status()).ids.every((entry) => !entry.unlocked && !entry.stored)).toBe(
        true,
      )
      await expect(stat(secrets)).rejects.toThrow()
    })

    it('marks the IDs the project names and says which ones no file uses', async () => {
      await writeFile(
        join(root, 'ansible.cfg'),
        '[defaults]\nvault_identity_list = default@prompt, ghost@prompt\n',
      )
      const ids = (await makeService().status()).ids
      const byId = Object.fromEntries(ids.map((entry) => [entry.id, entry]))
      expect(byId['default']).toMatchObject({ declared: true })
      expect(byId['default']!.files).toBeGreaterThan(0)
      expect(byId['ghost']).toMatchObject({ declared: true, files: 0 })
    })

    it('takes the right password after trying it on a file of the vault', async () => {
      const service = makeService()
      expect(await service.unlock('default', password, false)).toEqual({ status: 'verified' })
      expect((await service.status()).ids).toEqual([
        expect.objectContaining({ id: 'default', unlocked: true, stored: false }),
      ])
    })

    it('takes a password it cannot check, because the project has no file of that vault', async () => {
      const service = makeService()
      expect(await service.unlock('dev', 'anything', false)).toEqual({ status: 'unchecked' })
      expect((await service.status()).ids).toContainEqual(
        expect.objectContaining({ id: 'dev', unlocked: true, stored: false, files: 0 }),
      )
    })

    it('stays unlocked after a restart when the password was remembered, and not otherwise', async () => {
      await makeService().unlock('default', password, true)
      const restarted = makeService()
      expect((await restarted.status()).ids).toEqual([
        expect.objectContaining({ id: 'default', unlocked: true, stored: true }),
      ])
      expect(await restarted.readFile(vaultFile)).toMatchObject({ status: 'ok' })

      clearSecrets()
      secrets = join(await mkdtemp(join(tmpdir(), 'playwerk-secrets-')), 'vault-secrets.json')
      await makeService().unlock('default', password, false)
      expect(
        (await makeService().status()).ids.find((entry) => entry.id === 'default')?.unlocked ??
          false,
      ).toBe(false)
    })

    it('locks one ID or all, also in the keychain', async () => {
      const service = makeService()
      await service.unlock('default', password, true)
      await service.readFile(vaultFile) // the ID is known from the file now, so it stays in the list
      expect((await service.lock('default')).ids).toEqual([
        expect.objectContaining({ id: 'default', unlocked: false, stored: false }),
      ])
      expect(
        (await makeService().status()).ids.every((entry) => !entry.unlocked && !entry.stored),
      ).toBe(true)
      expect(await service.readFile(vaultFile)).toEqual({ status: 'locked', id: 'default' })
    })

    it('locks all IDs of the project at once', async () => {
      const service = makeService()
      await service.unlock('default', password, true)
      await service.unlock('dev', 'dev-pass', false)
      expect((await service.lock()).ids.every((entry) => !entry.unlocked)).toBe(true)
      // What stays in the list is what the files of the project show, not a password.
      expect((await makeService().status()).ids.map((entry) => entry.id)).toEqual(['default'])
    })

    it('refuses an ID that is not a label, and a password that cannot be used', async () => {
      const service = makeService()
      await expect(service.unlock('../x', 'p', false)).rejects.toBeInstanceOf(VaultInputError)
      await expect(service.unlock('dev;rm', 'p', false)).rejects.toBeInstanceOf(VaultInputError)
      await expect(service.unlock('dev', '', false)).rejects.toBeInstanceOf(VaultInputError)
      await expect(service.unlock('dev', 'two\nlines', false)).rejects.toBeInstanceOf(
        VaultInputError,
      )
    })

    it('says so when ansible-vault is not installed', async () => {
      const service = makeService({ locateTool: () => Promise.resolve(undefined) })
      await expect(service.unlock('default', password, false)).rejects.toMatchObject({
        reason: 'tool-missing',
      })
      await expect(service.unlock('default', password, false)).rejects.toBeInstanceOf(
        VaultToolError,
      )
    })
  })

  describe('viewing and editing a vault file', () => {
    it('shows the decrypted text of an encrypted file', async () => {
      const service = makeService()
      await service.unlock('default', password, false)
      const result = await service.readFile(vaultFile)
      expect(result).toMatchObject({ status: 'ok', id: 'default' })
      expect((result as { content: string }).content).toContain('vault_api_token: test-api-token')
    })

    it('says "wrong password" for a password that does not open the file', async () => {
      const service = makeService()
      await service
        .unlock('default', 'plausible but wrong', false) // unchecked? no: a file of the vault exists, so this is refused
        .catch(() => undefined)
      // Remember a wrong password without checking, as when the project had no file at first:
      await service['deps'].store.set(root, 'default', 'plausible but wrong', false)
      expect(await service.readFile(vaultFile)).toEqual({ status: 'wrong-password', id: 'default' })
    })

    it('is not for a file that is not encrypted', async () => {
      const service = makeService()
      expect(await service.readFile('ansible.cfg')).toEqual({ status: 'not-a-vault-file' })
    })

    it('encrypts what is saved: the file on disk is encrypted, and ansible-vault shows the new text', async () => {
      const service = makeService()
      await service.unlock('default', password, false)
      const before = await service.readFile(vaultFile)
      const mtimeMs = (before as { mtimeMs: number }).mtimeMs

      await service.writeFile(
        vaultFile,
        'vault_api_token: a-new-token\nextra: ünïcode ✓\n',
        mtimeMs,
      )

      const onDisk = await readFile(join(root, vaultFile), 'utf8')
      expect(onDisk.startsWith('$ANSIBLE_VAULT;1.1;AES256\n')).toBe(true) // same format, no label added
      expect(onDisk).not.toContain('a-new-token')
      expect(onDisk).not.toContain('ünïcode')
      expect(await view()).toBe('vault_api_token: a-new-token\nextra: ünïcode ✓\n')
    })

    it('leaves the file as it was when the encryption fails (a locked vault), and writes no plain text', async () => {
      const service = makeService()
      const original = await readFile(join(root, vaultFile), 'utf8')
      await expect(
        service.writeFile(vaultFile, 'plain: secret-plain-text\n'),
      ).rejects.toBeInstanceOf(VaultInputError)
      expect(await readFile(join(root, vaultFile), 'utf8')).toBe(original)
      // And no plain text left anywhere in the project.
      expect(execSync(`grep -r "secret-plain-text" ${root} || true`).toString()).toBe('')
    })

    it('does not overwrite a change made by someone else since the file was read', async () => {
      const service = makeService()
      await service.unlock('default', password, false)
      const read = (await service.readFile(vaultFile)) as { mtimeMs: number }
      await new Promise((resolve) => setTimeout(resolve, 20))
      await run(
        'ansible-vault',
        [
          'encrypt_string',
          '--vault-password-file',
          join(root, '.vault-pass-test'),
          'x',
          '--name',
          'y',
        ],
        { cwd: root, env },
      )
      await writeFile(join(root, vaultFile), await readFile(join(root, vaultFile)), { flag: 'w' }) // touches the time
      await expect(
        service.writeFile(vaultFile, 'a: 1\n', read.mtimeMs - 1000),
      ).rejects.toBeInstanceOf(ConflictError)
    })

    it('keeps the ID label of a file that has one, and encrypts a new file with the only password', async () => {
      const service = makeService()
      await service.unlock('dev', 'dev-password-ü', false)
      await service.writeFile('labelled.yml', 'a: 1\n')
      const header = (await readFile(join(root, 'labelled.yml'), 'utf8')).split('\n', 1)[0]
      expect(header).toBe('$ANSIBLE_VAULT;1.2;AES256;dev')

      await service.writeFile('labelled.yml', 'a: 2\n')
      expect((await readFile(join(root, 'labelled.yml'), 'utf8')).split('\n', 1)[0]).toBe(
        '$ANSIBLE_VAULT;1.2;AES256;dev',
      )
      expect(await service.readFile('labelled.yml')).toMatchObject({
        status: 'ok',
        id: 'dev',
        content: 'a: 2\n',
      })
    })

    it('copes with a password full of special characters', async () => {
      const special = `pässwörd "quoted" 'single' $HOME \`tick\` ;|&<> 日本語`
      const service = makeService()
      await service.unlock('odd', special, false)
      await service.writeFile('odd.yml', 'k: v\n')
      expect(await service.readFile('odd.yml')).toMatchObject({ status: 'ok', content: 'k: v\n' })
    })
  })

  describe('single values', () => {
    const inlineCiphertext = async () => {
      const text = await readFile(join(root, 'inventory/group_vars/prod/main.yml'), 'utf8')
      return text.split('db_password: !vault |\n')[1]!.split('\n\n')[0]!
    }

    it('shows an inline encrypted value, the same as ansible-vault itself decrypts it', async () => {
      const service = makeService()
      await service.unlock('default', password, false)
      const ciphertext = await inlineCiphertext()
      const result = await service.decryptValue(ciphertext)

      const expected = spawnSync(
        'ansible-vault',
        ['decrypt', '--vault-password-file', join(root, '.vault-pass-test'), '--output', '-', '-'],
        {
          cwd: root,
          env,
          input:
            ciphertext
              .split('\n')
              .map((line) => line.trim())
              .join('\n') + '\n',
          encoding: 'utf8',
        },
      )
      expect(expected.status).toBe(0)
      expect(result).toEqual({ status: 'ok', text: expected.stdout })
      expect((result as { text: string }).text.length).toBeGreaterThan(0)
    })

    it('says "locked" without a password, and "invalid" for text that is not encrypted', async () => {
      const service = makeService()
      expect(await service.decryptValue(await inlineCiphertext())).toEqual({
        status: 'locked',
        id: 'default',
      })
      expect(await service.decryptValue('just text')).toEqual({ status: 'invalid' })
    })

    it('encrypts a value into YAML that can be pasted, and the value can be read back', async () => {
      const service = makeService()
      await service.unlock('default', password, false)
      const yaml = await service.encryptValue('default', 'my-secret-value ü', 'api_key')

      expect(yaml.startsWith('api_key: !vault |\n')).toBe(true)
      expect(yaml).toContain('$ANSIBLE_VAULT;1.1;AES256')
      expect(yaml).not.toContain('my-secret-value')
      const ciphertext = yaml.split('!vault |\n')[1]!
      expect(await service.decryptValue(ciphertext)).toEqual({
        status: 'ok',
        text: 'my-secret-value ü',
      })
    })

    it('puts the vault ID into the encrypted value', async () => {
      const service = makeService()
      await service.unlock('prod', 'prod-password', false)
      expect(await service.encryptValue('prod', 'x', 'v')).toContain(
        '$ANSIBLE_VAULT;1.2;AES256;prod',
      )
    })

    it('refuses a name that is not a variable, a locked vault and an empty value', async () => {
      const service = makeService()
      await expect(service.encryptValue('default', 'x', 'not a name')).rejects.toBeInstanceOf(
        VaultInputError,
      )
      await expect(service.encryptValue('default', 'x', 'name')).rejects.toBeInstanceOf(
        VaultInputError,
      ) // locked
      await service.unlock('default', password, false)
      await expect(service.encryptValue('default', '', 'name')).rejects.toBeInstanceOf(
        VaultInputError,
      )
      await expect(service.encryptValue('default', 'x', '$(id)')).rejects.toBeInstanceOf(
        VaultInputError,
      )
    })
  })

  describe('running Ansible with the vault', () => {
    const play = async (service: VaultService, withVault: boolean) => {
      const events: unknown[] = []
      const result = await runAnsibleWithVault(
        withVault ? service : { session: () => Promise.resolve(undefined) },
        controller,
        {
          tool: 'ansible-playbook',
          args: ['playbooks/vault-demo.yml'],
          cwd: root,
          callbackPluginsDir: pluginsDir,
          timeoutMs: 120_000,
          onEvent: (event) => events.push(event),
        },
        env,
      )
      return { result, events }
    }

    it('a playbook with vault variables runs when the vault is unlocked', async () => {
      const service = makeService()
      await service.unlock('default', password, false)
      const { result, events } = await play(service, true)
      expect(result.exitCode).toBe(0)
      expect(JSON.stringify(events)).toContain('"status":"ok"')
    }, 120_000)

    it('and fails without it, saying why', async () => {
      const { result, events } = await play(makeService(), false)
      expect(result.exitCode).not.toBe(0)
      expect(JSON.stringify(events)).toMatch(/vault|decrypt/i)
    }, 120_000)

    it('has no session when nothing is unlocked', async () => {
      expect(await makeService().session()).toBeUndefined()
    })
  })

  describe('the password stays secret', () => {
    afterEach(() => vi.restoreAllMocks())

    /** Every place where a password could be left, looked at while and after a real use of the vault. */
    it('is in no log line, no process argument list, no environment variable, and no file', async () => {
      const logged: string[] = []
      for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, method).mockImplementation(
          (...parts: unknown[]) => void logged.push(parts.join(' ')),
        )
      }

      const service = makeService()
      const sampled: string[] = []
      let sampling = true
      const sampler = (async () => {
        while (sampling) {
          // The command lines and environments of everything running for this user.
          sampled.push(execSync('ps -axeww -o args=').toString())
          await new Promise((resolve) => setTimeout(resolve, 15))
        }
      })()

      await service.unlock('default', password, true)
      await service.readFile(vaultFile)
      await service.writeFile(vaultFile, 'vault_api_token: abcdefghijklmn\n')
      await service.encryptValue('default', 'a value', 'name')
      const session = await service.session()
      const { result } = await runAnsible(
        controller,
        {
          tool: 'ansible-playbook',
          args: ['playbooks/vault-demo.yml', ...session!.args],
          cwd: root,
          callbackPluginsDir: pluginsDir,
          env: session!.env,
          onEvent: () => undefined,
        },
        env,
      ).then((r) => ({ result: r }))
      await session!.close()
      sampling = false
      await sampler

      expect(result.exitCode).toBe(0)
      expect(sampled.length).toBeGreaterThan(3)
      expect(sampled.filter((snapshot) => snapshot.includes(password))).toEqual([])
      expect(logged.filter((line) => line.includes(password))).toEqual([])

      // Files: what the app wrote into the system's temporary folder, and its own settings file.
      expect(await readdir(sessionTemp)).toEqual([]) // the socket folders are gone
      expect(await readFile(secrets, 'utf8')).not.toContain(password)
      // The project holds the password only where the fixture puts it on purpose (see its README).
      const leftovers = execSync(
        `grep -rl --exclude=.vault-pass-test --exclude=README.md -F -e "${password}" ${root} ${join(secrets, '..')} || true`,
      )
        .toString()
        .trim()
      expect(leftovers).toBe('')
    }, 180_000)
  })
})
