import { readFile, stat } from 'node:fs/promises'
import {
  DEFAULT_VAULT_ID,
  MAX_VAULT_TEXT_BYTES,
  VAULT_ID_PATTERN,
  type DecryptValueResult,
  type UnlockResult,
  type VaultIdStatus,
  type VaultOverview,
  type VaultReadResult,
  type VaultStatus,
} from '@shared/vault'
import type { FileStat } from '@shared/workspace'
import type { Controller, RunResult } from '../bridge/controller'
import { resolveInside, normaliseRelative } from '../workspace/safe-path'
import { writeTextFile } from '../workspace/files'
import { dedentVaultValue, parseVaultHeader } from './header'
import { discoverVaultIds } from './ids'
import { vaultOverview } from './overview'
import { findVaultFiles } from './scan'
import type { SecretStore } from './secret-store'
import { startVaultSession } from './session'

/** The app cannot use Vault: `ansible-vault` is not installed, or failed in a way the user cannot fix by retyping. */
export class VaultToolError extends Error {
  constructor(
    readonly reason: 'tool-missing' | 'failed',
    message: string,
  ) {
    super(message)
    this.name = 'VaultToolError'
  }
}

/** The input cannot be used (an ID that is not a label, a password with a line break, a name that is not a variable). */
export class VaultInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VaultInputError'
  }
}

export interface VaultServiceDeps {
  getRoot: () => Promise<string | undefined>
  /** The vault IDs the project file names. */
  projectVaultIds: (root: string) => Promise<string[]>
  store: SecretStore
  controller: () => Promise<Controller>
  locateTool: (tool: string) => Promise<string | undefined>
  /** The environment for the tools: the user's PATH. */
  toolEnv: () => Promise<Readonly<Record<string, string>>>
  /** The program Ansible runs to get a password (`vault-client.py`). */
  clientProgram: string
  /** Where the password channel's folder is made; the system's temporary folder when left out (tests give their own). */
  tempDir?: string
}

const NO_PROJECT = 'No project is open.'
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const MAX_PASSWORD_LENGTH = 1024

/** `ansible-vault` says this when a password does not open a file. */
const DECRYPTION_FAILED =
  /decryption failed|no vault secrets|incorrect vault password|did not decrypt/i

/**
 * Vault for the open project: which passwords are known, entering and forgetting them, viewing
 * and saving encrypted files, and single encrypted values. The passwords stay in this process; each
 * call to `ansible-vault` gets them through a socket that exists for that call only (session.ts),
 * and the text to encrypt goes through the tool's standard input, never through a file.
 */
export class VaultService {
  /** IDs seen in a project's encrypted files, so they show up before a password is entered. */
  private readonly seen = new Map<string, Set<string>>()

  constructor(private readonly deps: VaultServiceDeps) {}

  /** The encrypted files of each project, looked up at most every few seconds (the status is asked for often). */
  private readonly filesCache = new Map<string, { at: number; files: Map<string, number> }>()

  private async filesPerId(root: string): Promise<Map<string, number>> {
    const known = this.filesCache.get(root)
    if (known && Date.now() - known.at < 5000) return known.files
    const counts = new Map<string, number>()
    for (const file of await findVaultFiles(root)) {
      counts.set(file.id, (counts.get(file.id) ?? 0) + 1)
    }
    this.filesCache.set(root, { at: Date.now(), files: counts })
    return counts
  }

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new VaultInputError(NO_PROJECT)
    return root
  }

  /* ---------- status ---------- */

  async status(): Promise<VaultStatus> {
    const root = await this.root()
    const { store } = this.deps
    const stored = await store.storedIds(root)
    // A remembered password is taken up at once, so the vault is open after a restart.
    await Promise.all(stored.map((id) => store.get(root, id)))
    const unlocked = new Set(store.sessionIds(root))

    const declared = await discoverVaultIds(root, await this.deps.projectVaultIds(root))
    const files = await this.filesPerId(root)
    const ids = new Set([
      ...declared,
      ...stored,
      ...unlocked,
      ...(this.seen.get(root) ?? []),
      ...files.keys(),
    ])
    return {
      storage: store.storage,
      ids: [...ids].map((id): VaultIdStatus => ({
        id,
        unlocked: unlocked.has(id),
        stored: stored.includes(id),
        declared: declared.includes(id),
        files: files.get(id) ?? 0,
      })),
    }
  }

  private noteSeen(root: string, id: string): void {
    const ids = this.seen.get(root) ?? new Set<string>()
    ids.add(id)
    this.seen.set(root, ids)
  }

  /** Every password the app knows for the project, by ID. */
  private async passwords(root: string): Promise<Map<string, string>> {
    const { store } = this.deps
    const ids = new Set([...(await store.storedIds(root)), ...store.sessionIds(root)])
    const passwords = new Map<string, string>()
    for (const id of ids) {
      const password = await store.get(root, id)
      if (password !== undefined) passwords.set(id, password)
    }
    return passwords
  }

  /** Where the project keeps things encrypted, and where secrets stand in plain text (no values). */
  async overview(): Promise<VaultOverview> {
    const root = await this.root()
    const overview = await vaultOverview(root)
    for (const file of overview.files) this.noteSeen(root, file.id)
    return overview
  }

  /* ---------- running ansible-vault ---------- */

  private async vault(
    root: string,
    args: string[],
    passwords: Map<string, string>,
    stdin?: string,
  ): Promise<RunResult> {
    const tool = await this.deps.locateTool('ansible-vault')
    if (!tool) throw new VaultToolError('tool-missing', 'ansible-vault was not found.')

    const session = await startVaultSession(passwords, {
      clientProgram: this.deps.clientProgram,
      ...(this.deps.tempDir && { tempDir: this.deps.tempDir }),
    })
    try {
      return await (
        await this.deps.controller()
      ).run(tool, [...args, ...session.args], {
        cwd: root,
        env: { ...(await this.deps.toolEnv()), ...session.env },
        ...(stdin !== undefined && { stdin }),
        timeoutMs: 60_000,
        maxCapturedBytes: MAX_VAULT_TEXT_BYTES * 2,
      })
    } finally {
      await session.close()
    }
  }

  private wrongPassword(result: RunResult): boolean {
    return DECRYPTION_FAILED.test(result.stderr) || DECRYPTION_FAILED.test(result.stdout)
  }

  /* ---------- unlocking ---------- */

  async unlock(id: string, password: string, remember: boolean): Promise<UnlockResult> {
    if (!VAULT_ID_PATTERN.test(id)) throw new VaultInputError('That is not a vault ID.')
    if (password === '' || password.length > MAX_PASSWORD_LENGTH || /[\r\n]/.test(password)) {
      throw new VaultInputError('The password cannot be used.')
    }
    const root = await this.root()

    // Try it on a real file of this vault before it is kept: a typo must not be saved.
    const [file] = await findVaultFiles(root, (found) =>
      found.some((candidate) => candidate.id === id),
    )
    const sample = file && file.id === id ? file : undefined
    let verified: UnlockResult['status'] = 'unchecked'
    if (sample) {
      const result = await this.vault(
        root,
        ['decrypt', '--output', '-', sample.path],
        new Map([[id, password]]),
      )
      if (result.exitCode !== 0) {
        if (this.wrongPassword(result)) return { status: 'wrong-password' }
        throw new VaultToolError('failed', 'ansible-vault failed.')
      }
      verified = 'verified'
    }

    await this.deps.store.set(root, id, password, remember)
    return { status: verified }
  }

  /** Forgets one password, or all of the project, in memory and in the keychain. */
  async lock(id?: string): Promise<VaultStatus> {
    const root = await this.root()
    if (id === undefined) await this.deps.store.removeAll(root)
    else await this.deps.store.remove(root, id)
    return this.status()
  }

  /* ---------- files ---------- */

  async readFile(path: string): Promise<VaultReadResult> {
    const root = await this.root()
    const rel = normaliseRelative(path)
    const absolute = await resolveInside(root, rel)
    const info = await stat(absolute)
    if (info.size > MAX_VAULT_TEXT_BYTES) return { status: 'not-a-vault-file' }

    const header = parseVaultHeader((await readFile(absolute)).subarray(0, 200).toString('latin1'))
    if (!header) return { status: 'not-a-vault-file' }
    this.noteSeen(root, header.id)

    const passwords = await this.passwords(root)
    if (passwords.size === 0) return { status: 'locked', id: header.id }

    const result = await this.vault(root, ['decrypt', '--output', '-', rel], passwords)
    if (result.exitCode !== 0) {
      if (!this.wrongPassword(result)) throw new VaultToolError('failed', 'ansible-vault failed.')
      return passwords.has(header.id)
        ? { status: 'wrong-password', id: header.id }
        : { status: 'locked', id: header.id }
    }
    return {
      status: 'ok',
      id: header.id,
      content: result.stdout,
      mtimeMs: info.mtimeMs,
      size: info.size,
    }
  }

  /**
   * Encrypts `content` and writes the result to the file. The text goes to ansible-vault through its
   * standard input; if the encryption fails, nothing is written, so the plain text never reaches the disk.
   */
  async writeFile(path: string, content: string, expectedMtimeMs?: number): Promise<FileStat> {
    const root = await this.root()
    const rel = normaliseRelative(path)
    if (Buffer.byteLength(content) > MAX_VAULT_TEXT_BYTES)
      throw new VaultInputError('The text is too large.')

    // A file that exists keeps its vault ID; a new one is encrypted with the only password, if there is one.
    const absolute = await resolveInside(root, rel)
    const existing = await readFile(absolute).then(
      (data) => parseVaultHeader(data.subarray(0, 200).toString('latin1')),
      () => undefined,
    )
    const passwords = await this.passwords(root)
    const id = existing?.id ?? (passwords.size === 1 ? [...passwords.keys()][0]! : undefined)
    const password = id === undefined ? undefined : passwords.get(id)
    if (id === undefined || password === undefined)
      throw new VaultInputError('The vault is locked.')

    const result = await this.vault(
      root,
      [
        'encrypt',
        '--output',
        '-',
        ...(id === DEFAULT_VAULT_ID ? [] : ['--encrypt-vault-id', id]),
        '-',
      ],
      new Map([[id, password]]),
      content,
    )
    if (result.exitCode !== 0 || !parseVaultHeader(result.stdout)) {
      throw new VaultToolError('failed', 'The text could not be encrypted.')
    }
    return writeTextFile(root, rel, result.stdout, { expectedMtimeMs })
  }

  /* ---------- single values ---------- */

  async decryptValue(ciphertext: string): Promise<DecryptValueResult> {
    const root = await this.root()
    const header = parseVaultHeader(ciphertext)
    if (!header || Buffer.byteLength(ciphertext) > MAX_VAULT_TEXT_BYTES)
      return { status: 'invalid' }

    const passwords = await this.passwords(root)
    if (passwords.size === 0) return { status: 'locked', id: header.id }
    const result = await this.vault(
      root,
      ['decrypt', '--output', '-', '-'],
      passwords,
      dedentVaultValue(ciphertext),
    )
    if (result.exitCode !== 0) {
      if (!this.wrongPassword(result)) throw new VaultToolError('failed', 'ansible-vault failed.')
      return passwords.has(header.id)
        ? { status: 'wrong-password', id: header.id }
        : { status: 'locked', id: header.id }
    }
    return { status: 'ok', text: result.stdout }
  }

  /** The YAML for a variable with an encrypted value: `name: !vault |` and the indented lines. */
  async encryptValue(id: string, text: string, name: string): Promise<string> {
    if (!VAULT_ID_PATTERN.test(id)) throw new VaultInputError('That is not a vault ID.')
    if (!VARIABLE_NAME.test(name)) throw new VaultInputError('That is not a variable name.')
    if (text === '' || Buffer.byteLength(text) > MAX_VAULT_TEXT_BYTES)
      throw new VaultInputError('The value cannot be used.')

    const root = await this.root()
    const password = await this.deps.store.get(root, id)
    if (password === undefined) throw new VaultInputError('The vault is locked.')

    const result = await this.vault(
      root,
      [
        'encrypt_string',
        '--stdin-name',
        name,
        ...(id === DEFAULT_VAULT_ID ? [] : ['--encrypt-vault-id', id]),
      ],
      new Map([[id, password]]),
      text,
    )
    if (result.exitCode !== 0 || !result.stdout.includes('$ANSIBLE_VAULT;')) {
      throw new VaultToolError('failed', 'The value could not be encrypted.')
    }
    return result.stdout.trimEnd() + '\n'
  }

  /* ---------- for runs of Ansible ---------- */

  /**
   * Arguments and environment that let one run of Ansible use every unlocked password (undefined
   * when none is). Close the session when the run has ended.
   */
  async session() {
    const root = await this.root()
    const passwords = await this.passwords(root)
    if (passwords.size === 0) return undefined
    return startVaultSession(passwords, {
      clientProgram: this.deps.clientProgram,
      ...(this.deps.tempDir && { tempDir: this.deps.tempDir }),
    })
  }
}
