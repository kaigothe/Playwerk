import { mkdir, readdir, readFile, stat, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { EncryptSecretResult, SecretsResult } from '@shared/check'
import {
  applyExceptions,
  formatException,
  MAX_SCANNED_BYTES,
  SKIPPED_FOLDER_NAMES,
  parseExceptions,
  rules,
  scanText,
  type SecretFinding,
} from '@shared/secrets/scan'
import { insideProject } from '../inventory/sources'
import { ConflictError, writeTextFile } from '../workspace/files'
import type { VaultService } from '../vault/service'
import { VaultInputError, VaultToolError } from '../vault/service'

export const IGNORE_FILE = '.playwerk/secrets-ignore'

export class SecretsInputError extends Error {}

const MAX_FILES = 5000

export interface SecretsDeps {
  getRoot: () => Promise<string | undefined>
  vault: Pick<VaultService, 'status' | 'encryptValue'>
}

/** Text that is not a text file: a NUL byte in the first bytes. */
function looksBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 8000).includes(0)
}

export class SecretsService {
  constructor(private readonly deps: SecretsDeps) {}

  private async root(): Promise<string> {
    const root = await this.deps.getRoot()
    if (!root) throw new SecretsInputError('No project is open.')
    return root
  }

  private async exceptions(root: string) {
    const text = await readFile(join(root, IGNORE_FILE), 'utf8').catch(() => '')
    return parseExceptions(text)
  }

  private async scanOne(root: string, rel: string): Promise<SecretFinding[]> {
    const info = await stat(join(root, rel)).catch(() => undefined)
    if (!info?.isFile() || info.size > MAX_SCANNED_BYTES) return []
    const buffer = await readFile(join(root, rel)).catch(() => undefined)
    if (!buffer || looksBinary(buffer)) return []
    return scanText(rel, buffer.toString('utf8'))
  }

  /** Scans one file (when it is saved) or the whole project, and leaves out what an exception covers. */
  async scan(path?: string, paths?: string[]): Promise<SecretsResult> {
    const root = await this.root()
    const { exceptions, problems } = await this.exceptions(root)
    const all: SecretFinding[] = []
    let incomplete = false

    if (paths !== undefined) {
      // A chosen set of files, e.g. what a commit is about to take in.
      for (const one of paths) {
        const rel = insideProject(root, one)
        if (rel === undefined) throw new SecretsInputError('The path must be inside the project.')
        all.push(...(await this.scanOne(root, rel)))
      }
    } else if (path !== undefined && path !== '') {
      const rel = insideProject(root, path)
      if (rel === undefined) throw new SecretsInputError('The path must be inside the project.')
      all.push(...(await this.scanOne(root, rel)))
    } else {
      let count = 0
      const walk = async (dir: string, depth: number): Promise<void> => {
        if (depth > 10 || incomplete) return
        const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
          if (SKIPPED_FOLDER_NAMES.has(entry.name)) continue
          const rel = dir === '' ? entry.name : `${dir}/${entry.name}`
          if (entry.isDirectory()) await walk(rel, depth + 1)
          else if (entry.isFile()) {
            if (++count > MAX_FILES) {
              incomplete = true
              return
            }
            all.push(...(await this.scanOne(root, rel)))
          }
        }
      }
      await walk('', 0)
    }

    const findings = applyExceptions(all, exceptions)
    return {
      status: 'ok',
      findings: findings.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line),
      excepted: all.length - findings.length,
      problems,
      incomplete,
    }
  }

  /** Adds an exception, with the reason, to `.playwerk/secrets-ignore`. */
  async ignore(path: string, rule: string, reason: string): Promise<void> {
    const root = await this.root()
    const rel = insideProject(root, path)
    if (rel === undefined) throw new SecretsInputError('The path must be inside the project.')
    if (rule !== '*' && !(rule in rules)) throw new SecretsInputError('Unknown rule.')
    if (reason.trim().length < 3) throw new SecretsInputError('An exception needs a reason.')
    if (/\s/.test(rel))
      throw new SecretsInputError('A path with spaces cannot be written to the exceptions file.')
    await mkdir(join(root, '.playwerk'), { recursive: true })
    const existing = await readFile(join(root, IGNORE_FILE), 'utf8').catch(() => '')
    const line = formatException({ path: rel, rule, reason })
    await appendFile(
      join(root, IGNORE_FILE),
      `${existing === '' || existing.endsWith('\n') ? '' : '\n'}${line}\n`,
    )
  }

  /**
   * Replaces the value of a variable that was found by its encrypted form (`!vault`), in the file.
   * The place is looked at again first: if the file is not what the scan saw, nothing is changed.
   */
  async encrypt(path: string, line: number, id?: string): Promise<EncryptSecretResult> {
    const root = await this.root()
    const rel = insideProject(root, path)
    if (rel === undefined) throw new SecretsInputError('The path must be inside the project.')
    const absolute = join(root, rel)
    const info = await stat(absolute).catch(() => undefined)
    const text = info?.isFile()
      ? await readFile(absolute, 'utf8').catch(() => undefined)
      : undefined
    if (info === undefined || text === undefined) return { status: 'changed' }

    const found = scanText(rel, text).find(
      (finding) =>
        finding.line === line &&
        finding.variable !== undefined &&
        (finding.rule === 'ansible-secret-variable' || finding.rule === 'high-entropy'),
    )
    if (!found?.variable) return { status: 'changed' }

    const lines = text.split('\n')
    const original = lines[line - 1]!
    const carriageReturn = original.endsWith('\r') ? '\r' : ''
    const body = original.replace(/\r$/, '')
    const match = /^(\s*(?:-\s+)?)["']?([A-Za-z_][\w.-]*)["']?\s*[:=]\s*(.*)$/.exec(body)
    if (!match || match[2] !== found.variable || !/[:]/.test(body.slice(match[1]!.length)))
      return { status: 'changed' }
    const raw = match[3]!
    const quoted = /^(["'])(.*)\1\s*(#.*)?$/.exec(raw.trim())
    const secret = quoted ? quoted[2]! : raw.trim().replace(/\s+#.*$/, '')
    if (secret === '') return { status: 'changed' }

    const status = await this.deps.vault.status()
    const unlocked = status.ids.find(
      (entry) => entry.unlocked && (id === undefined || entry.id === id),
    )
    if (!unlocked) return { status: 'locked', id: id ?? status.ids[0]?.id ?? 'default' }

    let yaml: string
    try {
      yaml = await this.deps.vault.encryptValue(unlocked.id, secret, found.variable)
    } catch (error) {
      if (error instanceof VaultInputError || error instanceof VaultToolError) {
        return { status: 'failed', message: error.message }
      }
      throw error
    }

    // The encrypted text keeps the indentation of the line it replaces (and of a list item's key).
    const base = match[1]!.replace(/-\s+$/, (marker) => ' '.repeat(marker.length))
    const encrypted = yaml.trimEnd().split('\n')
    const replaced = encrypted.map((part, index) =>
      index === 0 ? `${match[1]}${part}${carriageReturn}` : `${base}${part}${carriageReturn}`,
    )
    lines.splice(line - 1, 1, ...replaced)
    try {
      await writeTextFile(root, rel, lines.join('\n'), { expectedMtimeMs: info.mtimeMs })
    } catch (error) {
      if (error instanceof ConflictError) return { status: 'conflict' }
      throw error
    }
    return { status: 'ok', variable: found.variable, vaultId: unlocked.id }
  }
}
