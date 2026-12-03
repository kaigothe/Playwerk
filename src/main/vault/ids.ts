import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_VAULT_ID, VAULT_ID_PATTERN } from '@shared/vault'

/**
 * The vault IDs named in the `[defaults]` section of an ansible.cfg: `vault_identity_list`
 * (`dev@prompt, prod@./pass.sh`), `vault_identity` and, for the one unlabeled vault,
 * `vault_password_file`. Reads text; the order is the file's.
 */
export function vaultIdsFromAnsibleCfg(text: string): string[] {
  const ids: string[] = []
  let inDefaults = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue
    const section = /^\[(.+)\]$/.exec(line)
    if (section) {
      inDefaults = section[1] === 'defaults'
      continue
    }
    if (!inDefaults) continue
    const pair = /^([A-Za-z_]+)\s*[=:]\s*(.*)$/.exec(line)
    if (!pair) continue
    const [, key, value] = pair
    if (key === 'vault_identity_list') {
      for (const entry of value!.split(',')) {
        const id = entry.split('@')[0]?.trim()
        if (id) ids.push(id)
      }
    } else if (key === 'vault_identity' && value!.trim() !== '') {
      ids.push(value!.trim())
    } else if (key === 'vault_password_file' && value!.trim() !== '') {
      ids.push(DEFAULT_VAULT_ID)
    }
  }
  return ids
}

/** The vault IDs a project declares: its `.playwerk/project.json` first, then its ansible.cfg. */
export async function discoverVaultIds(root: string, fromProjectFile: string[]): Promise<string[]> {
  let cfg: string[] = []
  try {
    cfg = vaultIdsFromAnsibleCfg(await readFile(join(root, 'ansible.cfg'), 'utf8'))
  } catch {
    // No ansible.cfg, or not readable: it names no IDs.
  }
  // An ID goes into a command line: only a plain label is accepted, whatever a file says.
  return [...new Set([...fromProjectFile, ...cfg])].filter((id) => VAULT_ID_PATTERN.test(id))
}
