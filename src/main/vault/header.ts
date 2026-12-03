import { DEFAULT_VAULT_ID } from '@shared/vault'

export const VAULT_HEADER = '$ANSIBLE_VAULT;'

export interface VaultHeader {
  version: string
  cipher: string
  /** The vault ID label; `default` for a file without one. */
  id: string
}

/**
 * The header of encrypted text: `$ANSIBLE_VAULT;1.1;AES256` (no label) or
 * `$ANSIBLE_VAULT;1.2;AES256;dev` (with one). Undefined when the text is not encrypted.
 */
export function parseVaultHeader(text: string): VaultHeader | undefined {
  const line = text.trimStart().split(/\r?\n/, 1)[0]?.trim() ?? ''
  if (!line.startsWith(VAULT_HEADER)) return undefined
  const [, version, cipher, label] = line.split(';')
  if (!version || !cipher) return undefined
  return { version, cipher, id: label && label !== '' ? label : DEFAULT_VAULT_ID }
}

/**
 * A value from an inline `!vault |` block, as the lines of the block: the indentation is not part
 * of the encrypted text, and `ansible-vault` wants the lines as they were written to disk.
 */
export function dedentVaultValue(block: string): string {
  return (
    block
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .join('\n') + '\n'
  )
}
