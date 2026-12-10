/** One inline `!vault |` value in a YAML text. */
export interface InlineVaultValue {
  /** The line with `!vault` (1-based), where the lens goes. */
  line: number
  /** The encrypted text, the lines of the block as written. */
  ciphertext: string
  /** The name of the variable (`db_password`), when the value belongs to a key. */
  name?: string
}

const START = /^(\s*(?:-\s+)?)([^\s#][^:#]*:)?\s*!vault\s*\|[-+]?\s*$/

/**
 * Finds the encrypted values in a YAML text: a line that ends in `!vault |`, followed by the
 * lines that are indented deeper than the key. Whatever is not a vault block is left alone.
 */
export function findInlineVaultValues(text: string): InlineVaultValue[] {
  const lines = text.split(/\r?\n/)
  const found: InlineVaultValue[] = []
  for (let index = 0; index < lines.length; index++) {
    const match = START.exec(lines[index]!)
    if (!match) continue
    const keyIndent = (match[1] ?? '').replace(/-\s+$/, '').length
    const block: string[] = []
    let next = index + 1
    for (; next < lines.length; next++) {
      const line = lines[next]!
      if (line.trim() === '') continue
      const indent = line.length - line.trimStart().length
      if (indent <= keyIndent) break
      block.push(line.trim())
    }
    if (block.length > 0 && block[0]!.startsWith('$ANSIBLE_VAULT;')) {
      const name = (match[2] ?? '').replace(/:$/, '').trim()
      found.push({
        line: index + 1,
        ciphertext: block.join('\n') + '\n',
        ...(name !== '' && { name }),
      })
    }
    index = next - 1
  }
  return found
}
