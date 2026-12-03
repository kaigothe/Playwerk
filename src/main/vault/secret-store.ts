import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile, chmod } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { VaultStorage } from '@shared/vault'
import { registerSecret } from '../log'

/** The part of Electron's `safeStorage` the store uses; a stand-in in tests. */
export interface SafeStorage {
  isEncryptionAvailable: () => boolean
  encryptString: (plain: string) => Buffer
  decryptString: (encrypted: Buffer) => string
  /** Linux only: which keyring `safeStorage` ended up with. `basic_text` is no protection at all. */
  getSelectedStorageBackend?: () => string
}

interface StoreFile {
  schemaVersion: 1
  /** project key → vault ID → encrypted password, base64 */
  projects: Record<string, Record<string, string>>
}

/** A project is known by a hash of its path, so the file does not list the user's folders. */
export function projectKey(root: string): string {
  return createHash('sha256').update(root).digest('hex').slice(0, 32)
}

/**
 * Vault passwords. Kept for the session in memory; with `remember`, also in a file in the app's
 * data folder, encrypted by the system's keychain through `safeStorage`: the file alone is of no
 * use to anyone. Where the system has no safe place (Linux without a keyring, where `safeStorage`
 * would use a hard-coded key), nothing is written and the password lives until the app closes.
 */
export class SecretStore {
  private readonly session = new Map<string, Map<string, string>>()
  private loaded: StoreFile | undefined

  /** The file; asked for when needed, because the data folder is only known once the app has started. */
  private get file(): string {
    return typeof this.fileOrLocation === 'function' ? this.fileOrLocation() : this.fileOrLocation
  }

  constructor(
    private readonly fileOrLocation: string | (() => string),
    private readonly safeStorage: SafeStorage,
  ) {}

  get storage(): VaultStorage {
    if (!this.safeStorage.isEncryptionAvailable()) return 'session-only'
    // Linux: with no keyring, safeStorage falls back to "basic_text", a fixed key in the code.
    return this.safeStorage.getSelectedStorageBackend?.() === 'basic_text'
      ? 'session-only'
      : 'keychain'
  }

  private async read(): Promise<StoreFile> {
    if (this.loaded) return this.loaded
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as Partial<StoreFile>
      this.loaded =
        parsed.schemaVersion === 1 && parsed.projects
          ? (parsed as StoreFile)
          : { schemaVersion: 1, projects: {} }
    } catch {
      // No file yet, or one that cannot be read: nothing is stored.
      this.loaded = { schemaVersion: 1, projects: {} }
    }
    return this.loaded
  }

  private async write(data: StoreFile): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.tmp`
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    await rename(temporary, this.file)
    // Not for others, even though what it holds is encrypted.
    await chmod(this.file, 0o600)
  }

  /** The IDs that have a password stored for this project, without decrypting anything. */
  async storedIds(root: string): Promise<string[]> {
    return Object.keys((await this.read()).projects[projectKey(root)] ?? {})
  }

  /** The IDs that have a password in memory now. */
  sessionIds(root: string): string[] {
    return [...(this.session.get(root)?.keys() ?? [])]
  }

  /** A password, from memory or else from the keychain. */
  async get(root: string, id: string): Promise<string | undefined> {
    const known = this.session.get(root)?.get(id)
    if (known !== undefined) return known

    if (this.storage !== 'keychain') return undefined
    const encrypted = (await this.read()).projects[projectKey(root)]?.[id]
    if (encrypted === undefined) return undefined
    try {
      const password = this.safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
      this.remember(root, id, password)
      return password
    } catch {
      // The keychain no longer opens it (another user, a reset keychain): as if it was never stored.
      return undefined
    }
  }

  private remember(root: string, id: string, password: string): void {
    const forProject = this.session.get(root) ?? new Map<string, string>()
    forProject.set(id, password)
    this.session.set(root, forProject)
    // From now on the password is masked in every log line.
    registerSecret(password)
  }

  /** Keeps a password for the session and, if asked and possible, in the keychain. Returns where it ended up. */
  async set(root: string, id: string, password: string, remember: boolean): Promise<VaultStorage> {
    this.remember(root, id, password)
    if (!remember || this.storage !== 'keychain') return 'session-only'

    const data = await this.read()
    const key = projectKey(root)
    data.projects[key] = {
      ...data.projects[key],
      [id]: this.safeStorage.encryptString(password).toString('base64'),
    }
    await this.write(data)
    return 'keychain'
  }

  /** Forgets a password everywhere, in memory and in the keychain. */
  async remove(root: string, id: string): Promise<void> {
    this.session.get(root)?.delete(id)
    const data = await this.read()
    const key = projectKey(root)
    if (data.projects[key]?.[id] === undefined) return
    const { [id]: _removed, ...rest } = data.projects[key]
    if (Object.keys(rest).length > 0) data.projects[key] = rest
    else delete data.projects[key]
    await this.write(data)
  }

  /** Forgets the passwords of a project, or of all. */
  async removeAll(root: string): Promise<void> {
    for (const id of new Set([...this.sessionIds(root), ...(await this.storedIds(root))])) {
      await this.remove(root, id)
    }
  }
}
