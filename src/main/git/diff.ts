import type { DiffHunk, DiffLine, FileDiff } from '@shared/git'
import { DIFF_MAX_BYTES, DIFF_MAX_LINES } from '@shared/git'

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

/**
 * Parses the output of `git diff` for one file. Anything before the first hunk is read for
 * binary files and mode changes. Over the limits nothing is parsed (`too-large`).
 */
export function parseDiff(text: string): FileDiff {
  if (text === '') return { status: 'empty' }
  if (text.length > DIFF_MAX_BYTES) return { status: 'too-large' }
  const rows = text.split('\n')
  if (rows[rows.length - 1] === '') rows.pop()
  if (rows.length > DIFF_MAX_LINES) return { status: 'too-large' }

  const hunks: DiffHunk[] = []
  let current: DiffHunk | undefined
  let oldNo = 0
  let newNo = 0
  let additions = 0
  let deletions = 0
  let oldMode: string | undefined
  let newMode: string | undefined

  for (const row of rows) {
    const header = HUNK.exec(row)
    if (header) {
      current = {
        header: row,
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      }
      hunks.push(current)
      oldNo = current.oldStart
      newNo = current.newStart
      continue
    }
    if (!current) {
      if (/^Binary files .* differ$/.test(row) || row === 'GIT binary patch') {
        return { status: 'binary' }
      }
      if (row.startsWith('old mode ')) oldMode = row.slice(9)
      else if (row.startsWith('new mode ')) newMode = row.slice(9)
      continue
    }
    const marker = row[0]
    let line: DiffLine | undefined
    if (marker === '+') {
      line = { type: 'add', newNo: newNo++, text: row.slice(1) }
      additions++
    } else if (marker === '-') {
      line = { type: 'del', oldNo: oldNo++, text: row.slice(1) }
      deletions++
    } else if (marker === ' ') {
      line = { type: 'context', oldNo: oldNo++, newNo: newNo++, text: row.slice(1) }
    } else if (marker === '\\') {
      const last = current.lines[current.lines.length - 1]
      if (last) last.noNewline = true
      continue
    }
    if (line) current.lines.push(line)
  }

  if (hunks.length === 0 && oldMode === undefined) return { status: 'empty' }
  return {
    status: 'text',
    hunks,
    additions,
    deletions,
    ...(oldMode !== undefined && newMode !== undefined
      ? { mode: { from: oldMode, to: newMode } }
      : {}),
  }
}
