import { open, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { scanText } from '@shared/secrets/scan'
import { findInlineVaultValues } from '@shared/vault-values'
import type { VaultOverview } from '@shared/vault'
import { HIDDEN_DIRECTORIES } from '@shared/workspace'
import { parseVaultHeader } from './header'

const MAX_DEPTH = 8
const MAX_FILES = 3000
const MAX_TEXT_BYTES = 1024 * 1024
/** Folders that are generated, not the user's own work. */
const SKIPPED = new Set([...(HIDDEN_DIRECTORIES as readonly string[]), '.ansible', '.playwerk'])
const YAML = /\.ya?ml$/i

async function head(path: string): Promise<string> {
  let handle
  try {
    handle = await open(path, 'r')
    const buffer = Buffer.alloc(80)
    const { bytesRead } = await handle.read(buffer, 0, 80, 0)
    return buffer.toString('latin1', 0, bytesRead)
  } catch {
    return ''
  } finally {
    await handle?.close()
  }
}

/**
 * Where the project keeps things encrypted: whole files (by their header), single `!vault` values
 * in YAML files (with the variable they belong to), and variables that look like secrets but
 * stand in plain text (the scanner's rule, no rules of its own). Names and places only: no value
 * is read out of an encrypted file, and nothing found in plain text is passed on. Looks at a
 * bounded number of files; `incomplete` says when the project was bigger.
 */
export async function vaultOverview(root: string): Promise<VaultOverview> {
  const result: VaultOverview = { files: [], values: [], gaps: [], incomplete: false }
  let looked = 0

  const walk = async (relative: string, depth: number): Promise<void> => {
    if (result.incomplete) return
    let entries
    try {
      entries = await readdir(join(root, relative), { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (result.incomplete) return
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (entry.isDirectory()) {
        if (SKIPPED.has(entry.name)) continue
        if (depth >= MAX_DEPTH) {
          result.incomplete = true
          return
        }
        await walk(path, depth + 1)
      } else if (entry.isFile()) {
        if (++looked > MAX_FILES) {
          result.incomplete = true
          return
        }
        const absolute = join(root, path)
        const header = parseVaultHeader(await head(absolute))
        if (header) {
          result.files.push({ path, id: header.id })
          continue
        }
        if (!YAML.test(entry.name)) continue
        const info = await stat(absolute).catch(() => undefined)
        if (!info || info.size > MAX_TEXT_BYTES) continue
        const text = await readFile(absolute, 'utf8').catch(() => undefined)
        if (text === undefined) continue
        for (const value of findInlineVaultValues(text)) {
          const id = parseVaultHeader(value.ciphertext)?.id
          if (id) {
            result.values.push({
              path,
              line: value.line,
              id,
              ...(value.name !== undefined && { name: value.name }),
            })
          }
        }
        for (const finding of scanText(path, text)) {
          if (finding.rule === 'ansible-secret-variable' && finding.variable) {
            result.gaps.push({ path, line: finding.line, variable: finding.variable })
          }
        }
      }
    }
  }

  await walk('', 0)
  return result
}
