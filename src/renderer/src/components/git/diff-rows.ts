import type { DiffHunk, DiffLine } from '@shared/git'

/** One row of the side-by-side view: the old side and the new side (either may be empty). */
export interface SplitRow {
  left: DiffLine | undefined
  right: DiffLine | undefined
}

/**
 * Pairs the lines of a hunk for the side-by-side view: context on both sides, and a run of
 * deleted lines next to the run of added lines that follows it.
 */
export function splitRows(hunk: DiffHunk): SplitRow[] {
  const rows: SplitRow[] = []
  const lines = hunk.lines
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!
    if (line.type === 'context') {
      rows.push({ left: line, right: line })
      i++
      continue
    }
    const deleted: DiffLine[] = []
    const added: DiffLine[] = []
    while (lines[i]?.type === 'del') deleted.push(lines[i++]!)
    while (lines[i]?.type === 'add') added.push(lines[i++]!)
    for (let k = 0; k < Math.max(deleted.length, added.length); k++) {
      rows.push({ left: deleted[k], right: added[k] })
    }
  }
  return rows
}
