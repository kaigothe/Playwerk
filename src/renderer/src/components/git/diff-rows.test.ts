import { describe, expect, it } from 'vitest'
import type { DiffHunk } from '@shared/git'
import { splitRows } from './diff-rows'

const hunk: DiffHunk = {
  header: '@@ -1,4 +1,4 @@',
  oldStart: 1,
  oldLines: 4,
  newStart: 1,
  newLines: 4,
  lines: [
    { type: 'context', oldNo: 1, newNo: 1, text: 'a' },
    { type: 'del', oldNo: 2, text: 'b' },
    { type: 'del', oldNo: 3, text: 'c' },
    { type: 'add', newNo: 2, text: 'B' },
    { type: 'context', oldNo: 4, newNo: 3, text: 'd' },
    { type: 'add', newNo: 4, text: 'e' },
  ],
}

describe('splitRows', () => {
  it('puts a deleted run next to the added run and leaves gaps for the rest', () => {
    const rows = splitRows(hunk)
    expect(rows.map((row) => [row.left?.text, row.right?.text])).toEqual([
      ['a', 'a'],
      ['b', 'B'],
      ['c', undefined],
      ['d', 'd'],
      [undefined, 'e'],
    ])
  })
})
