/** One conflict in a file: the lines (1-based) of its three markers; `base` only in diff3 style. */
export interface ConflictBlock {
  start: number
  base?: number
  mid: number
  end: number
}

/** Which part is kept: the upper one, the lower one, or both one after the other. */
export type Take = 'upper' | 'lower' | 'both'

/** Finds the conflict blocks Git wrote (`<<<<<<<`, optional `|||||||`, `=======`, `>>>>>>>`). */
export function findConflictBlocks(text: string): ConflictBlock[] {
  const blocks: ConflictBlock[] = []
  let start: number | undefined
  let base: number | undefined
  let mid: number | undefined
  text.split(/\r?\n/).forEach((line, index) => {
    const number = index + 1
    if (line.startsWith('<<<<<<< ') || line === '<<<<<<<') {
      start = number
      base = undefined
      mid = undefined
    } else if (start !== undefined && mid === undefined && line.startsWith('|||||||')) {
      base = number
    } else if (start !== undefined && mid === undefined && line === '=======') {
      mid = number
    } else if (
      start !== undefined &&
      mid !== undefined &&
      (line.startsWith('>>>>>>> ') || line === '>>>>>>>')
    ) {
      blocks.push({ start, ...(base !== undefined ? { base } : {}), mid, end: number })
      start = undefined
    }
  })
  return blocks
}

/** The text with that block replaced by the part chosen; everything else stays as it is. */
export function resolveBlock(text: string, block: ConflictBlock, take: Take): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const upper = lines.slice(block.start, (block.base ?? block.mid) - 1)
  const lower = lines.slice(block.mid, block.end - 1)
  const kept = take === 'upper' ? upper : take === 'lower' ? lower : [...upper, ...lower]
  lines.splice(block.start - 1, block.end - block.start + 1, ...kept)
  return lines.join(eol)
}

/** What "mine" is, per running operation: in a rebase the lower part holds the user's own commit. */
export function mineIs(operation: string | undefined): 'upper' | 'lower' {
  return operation === 'rebase' ? 'lower' : 'upper'
}
