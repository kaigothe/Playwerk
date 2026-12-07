import { describe, expect, it } from 'vitest'
import { applyEdit, minimalEdit } from './minimal-edit'

const cases: Array<[string, string, string]> = [
  ['no change', 'a\nb\n', 'a\nb\n'],
  ['a line in the middle is changed', 'a\nb\nc\n', 'a\nX\nc\n'],
  ['lines are added in the middle', 'a\nc\n', 'a\nb\nc\n'],
  ['lines are added at the start', 'b\n', 'a\nb\n'],
  ['lines are added at the end', 'a\n', 'a\nb\n'],
  ['lines are deleted in the middle', 'a\nb\nc\n', 'a\nc\n'],
  ['lines are deleted at the end', 'a\nb\nc\n', 'a\n'],
  ['lines are deleted at the start', 'a\nb\n', 'b\n'],
  ['everything is deleted', 'a\nb\n', ''],
  ['it was empty', '', 'a\nb\n'],
  ['no final line break', 'a\nb', 'a\nb\nc'],
  ['the final line break goes away', 'a\nb\n', 'a\nb'],
  ['two lines swap', 'a\nb\nc\nd\n', 'a\nc\nb\nd\n'],
  ['repeated lines', 'x\nx\nx\n', 'x\nx\n'],
  ['repeated lines grow', 'x\nx\n', 'x\nx\nx\nx\n'],
  ['CRLF', 'a\r\nb\r\nc\r\n', 'a\r\nB\r\nc\r\n'],
]

describe('minimalEdit', () => {
  it.each(cases)('%s', (_name, before, after) => {
    const edit = minimalEdit(before, after)
    expect(edit === undefined ? before : applyEdit(before, edit)).toBe(after)
  })

  it('touches only the lines that differ', () => {
    const before = 'one\ntwo\nthree\nfour\n'
    const edit = minimalEdit(before, 'one\nTWO\nthree\nfour\n')!
    expect(before.slice(edit.start, edit.end)).toBe('two\n')
    expect(edit.text).toBe('TWO\n')
  })

  it('finds nothing to do for equal texts', () => {
    expect(minimalEdit('a\n', 'a\n')).toBeUndefined()
  })

  it('gives the same result as the text for many random line changes', () => {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let round = 0; round < 300; round++) {
      const lines = Array.from({ length: 1 + Math.floor(random() * 8) }, () =>
        String.fromCharCode(97 + Math.floor(random() * 3)),
      )
      const changed = [...lines]
      for (let k = 0; k < 3; k++) {
        const at = Math.floor(random() * (changed.length + 1))
        const choice = random()
        if (choice < 0.4) changed.splice(at, 0, String.fromCharCode(97 + Math.floor(random() * 3)))
        else if (choice < 0.8) changed.splice(at, 1)
        else if (at < changed.length) changed[at] = 'z'
      }
      const before = `${lines.join('\n')}${random() < 0.5 ? '\n' : ''}`
      const after = `${changed.join('\n')}${random() < 0.5 ? '\n' : ''}`
      const edit = minimalEdit(before, after)
      expect(edit === undefined ? before : applyEdit(before, edit)).toBe(after)
    }
  })
})
