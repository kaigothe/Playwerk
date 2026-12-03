import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearSecrets, maskSecrets } from '../log'
import { projectKey, SecretStore, type SafeStorage } from './secret-store'

/** A reversible stand-in for the keychain: not secure, only different from the plain text. */
function fakeSafeStorage(
  options: { available?: boolean; backend?: string; failDecrypt?: boolean } = {},
): SafeStorage {
  return {
    isEncryptionAvailable: () => options.available ?? true,
    encryptString: (plain) => Buffer.from(`ENC:${Buffer.from(plain).toString('hex')}`),
    decryptString: (encrypted) => {
      if (options.failDecrypt) throw new Error('keychain locked')
      return Buffer.from(encrypted.toString().replace('ENC:', ''), 'hex').toString()
    },
    ...(options.backend && { getSelectedStorageBackend: () => options.backend! }),
  }
}

let file: string
beforeEach(async () => {
  clearSecrets()
  file = join(await mkdtemp(join(tmpdir(), 'playwerk-secrets-')), 'vault-secrets.json')
})

const root = '/work/project'

describe('keeping a password', () => {
  it('keeps it in memory for the session', async () => {
    const store = new SecretStore(file, fakeSafeStorage())
    await store.set(root, 'dev', 'hunter2', false)
    expect(await store.get(root, 'dev')).toBe('hunter2')
    expect(store.sessionIds(root)).toEqual(['dev'])
  })

  it('writes nothing to disk unless asked', async () => {
    const store = new SecretStore(file, fakeSafeStorage())
    expect(await store.set(root, 'dev', 'hunter2', false)).toBe('session-only')
    await expect(stat(file)).rejects.toThrow()
  })

  it('with "remember", writes it encrypted: the file does not contain the password, in any form', async () => {
    const store = new SecretStore(file, fakeSafeStorage())
    expect(await store.set(root, 'dev', 'hunter2-Ünïcode', true)).toBe('keychain')

    const text = await readFile(file, 'utf8')
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain(Buffer.from('hunter2').toString('hex'))
    expect(text).not.toContain(Buffer.from('hunter2').toString('base64'))
    expect(JSON.parse(text)).toMatchObject({
      schemaVersion: 1,
      projects: { [projectKey(root)]: { dev: expect.any(String) } },
    })
    // The project's path is not in the file either.
    expect(text).not.toContain(root)
  })

  it('keeps the file for its owner only', async () => {
    await new SecretStore(file, fakeSafeStorage()).set(root, 'dev', 'x', true)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  it('finds a remembered password again in a new store, as after a restart', async () => {
    await new SecretStore(file, fakeSafeStorage()).set(root, 'dev', 'hunter2', true)
    const after = new SecretStore(file, fakeSafeStorage())
    expect(await after.storedIds(root)).toEqual(['dev'])
    expect(after.sessionIds(root)).toEqual([])
    expect(await after.get(root, 'dev')).toBe('hunter2')
    expect(after.sessionIds(root)).toEqual(['dev'])
  })

  it('keeps the passwords of different projects and IDs apart', async () => {
    const store = new SecretStore(file, fakeSafeStorage())
    await store.set('/a', 'dev', 'a-dev', true)
    await store.set('/a', 'prod', 'a-prod', true)
    await store.set('/b', 'dev', 'b-dev', true)
    const after = new SecretStore(file, fakeSafeStorage())
    expect(await after.get('/a', 'dev')).toBe('a-dev')
    expect(await after.get('/a', 'prod')).toBe('a-prod')
    expect(await after.get('/b', 'dev')).toBe('b-dev')
    expect(await after.get('/b', 'prod')).toBeUndefined()
    expect(await after.get('/c', 'dev')).toBeUndefined()
  })
})

describe('where it can be kept', () => {
  it('uses the keychain when the system has one', () => {
    expect(new SecretStore(file, fakeSafeStorage()).storage).toBe('keychain')
    expect(new SecretStore(file, fakeSafeStorage({ backend: 'gnome_libsecret' })).storage).toBe(
      'keychain',
    )
  })

  it.each([
    ['no encryption available', { available: false }],
    ['Linux without a keyring (basic_text)', { backend: 'basic_text' }],
  ])('keeps it in memory only: %s', async (_name, options) => {
    const store = new SecretStore(file, fakeSafeStorage(options))
    expect(store.storage).toBe('session-only')
    expect(await store.set(root, 'dev', 'hunter2', true)).toBe('session-only')
    await expect(stat(file)).rejects.toThrow() // asked to remember, but there is no safe place
    expect(await store.get(root, 'dev')).toBe('hunter2')
  })

  it('does not read what an earlier run stored when the system has no safe place now', async () => {
    await new SecretStore(file, fakeSafeStorage()).set(root, 'dev', 'hunter2', true)
    expect(
      await new SecretStore(file, fakeSafeStorage({ backend: 'basic_text' })).get(root, 'dev'),
    ).toBeUndefined()
  })
})

describe('forgetting', () => {
  it('removes a password from memory and from the keychain, and leaves the others', async () => {
    const store = new SecretStore(file, fakeSafeStorage())
    await store.set(root, 'dev', 'a', true)
    await store.set(root, 'prod', 'b', true)
    await store.remove(root, 'dev')

    const after = new SecretStore(file, fakeSafeStorage())
    expect(await after.storedIds(root)).toEqual(['prod'])
    expect(await store.get(root, 'dev')).toBeUndefined()
    expect(await store.get(root, 'prod')).toBe('b')
  })

  it('forgets all the passwords of a project', async () => {
    const store = new SecretStore(file, fakeSafeStorage())
    await store.set(root, 'dev', 'a', true)
    await store.set(root, 'prod', 'b', false)
    await store.set('/other', 'dev', 'c', true)
    await store.removeAll(root)
    expect(await store.get(root, 'dev')).toBeUndefined()
    expect(await store.get(root, 'prod')).toBeUndefined()
    expect(await new SecretStore(file, fakeSafeStorage()).get('/other', 'dev')).toBe('c')
  })

  it('forgetting what is not there does nothing', async () => {
    const store = new SecretStore(file, fakeSafeStorage())
    await expect(store.remove(root, 'nope')).resolves.toBeUndefined()
    await expect(stat(file)).rejects.toThrow()
  })
})

describe('when things go wrong', () => {
  it('treats a password the keychain cannot open as not stored', async () => {
    await new SecretStore(file, fakeSafeStorage()).set(root, 'dev', 'hunter2', true)
    expect(
      await new SecretStore(file, fakeSafeStorage({ failDecrypt: true })).get(root, 'dev'),
    ).toBeUndefined()
  })

  it('starts empty from a file that is not valid, or of another version', async () => {
    await writeFile(file, '{ broken')
    expect(await new SecretStore(file, fakeSafeStorage()).storedIds(root)).toEqual([])
    await writeFile(file, JSON.stringify({ schemaVersion: 9, projects: { x: {} } }))
    expect(await new SecretStore(file, fakeSafeStorage()).storedIds(root)).toEqual([])
  })
})

describe('logs', () => {
  it('masks a password in every log line from the moment it is known', async () => {
    const store = new SecretStore(file, fakeSafeStorage())
    expect(maskSecrets('the password is hunter2-xyz')).toContain('hunter2-xyz')
    await store.set(root, 'dev', 'hunter2-xyz', false)
    expect(maskSecrets('the password is hunter2-xyz')).toBe('the password is $REDACTED$')
  })

  it('masks one that is read back from the keychain at start', async () => {
    await new SecretStore(file, fakeSafeStorage()).set(root, 'dev', 'from-keychain', true)
    clearSecrets()
    await new SecretStore(file, fakeSafeStorage()).get(root, 'dev')
    expect(maskSecrets('x from-keychain y')).toBe('x $REDACTED$ y')
  })
})

describe('projectKey', () => {
  it('is the same for the same path and differs for another', () => {
    expect(projectKey('/a')).toBe(projectKey('/a'))
    expect(projectKey('/a')).not.toBe(projectKey('/b'))
    expect(projectKey('/a')).toMatch(/^[0-9a-f]{32}$/)
  })
})
