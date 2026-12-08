import { describe, expect, it } from 'vitest'
import { findConflictBlocks, mineIs, resolveBlock } from './conflict-blocks'

const text = [
  'a',
  '<<<<<<< HEAD',
  'up1',
  'up2',
  '=======',
  'low',
  '>>>>>>> abc (msg)',
  'z',
  '',
].join('\n')

describe('conflict blocks', () => {
  it('finds the markers of each block, also in diff3 style', () => {
    expect(findConflictBlocks(text)).toEqual([{ start: 2, mid: 5, end: 7 }])
    const diff3 = ['<<<<<<< HEAD', 'x', '||||||| base', 'b', '=======', 'y', '>>>>>>> t'].join('\n')
    expect(findConflictBlocks(diff3)).toEqual([{ start: 1, base: 3, mid: 5, end: 7 }])
    expect(findConflictBlocks('no conflict\n=======\n')).toEqual([])
  })

  it('keeps the upper part, the lower part or both, and the rest untouched', () => {
    const [block] = findConflictBlocks(text)
    expect(resolveBlock(text, block!, 'upper')).toBe('a\nup1\nup2\nz\n')
    expect(resolveBlock(text, block!, 'lower')).toBe('a\nlow\nz\n')
    expect(resolveBlock(text, block!, 'both')).toBe('a\nup1\nup2\nlow\nz\n')
  })

  it('leaves out the base part of a diff3 block and keeps CRLF', () => {
    const crlf = ['<<<<<<< HEAD', 'x', '||||||| b', 'old', '=======', 'y', '>>>>>>> t', ''].join(
      '\r\n',
    )
    const [block] = findConflictBlocks(crlf)
    expect(resolveBlock(crlf, block!, 'upper')).toBe('x\r\n')
    expect(resolveBlock(crlf, block!, 'both')).toBe('x\r\ny\r\n')
  })

  it('resolves the second block by its own lines after the first was resolved', () => {
    const two = [text.trimEnd(), '<<<<<<< HEAD', 'p', '=======', 'q', '>>>>>>> t', ''].join('\n')
    const blocks = findConflictBlocks(two)
    expect(blocks).toHaveLength(2)
    const once = resolveBlock(two, blocks[0]!, 'lower')
    expect(findConflictBlocks(once)).toHaveLength(1)
  })

  it('knows which part is the user’s own', () => {
    expect(mineIs('rebase')).toBe('lower')
    expect(mineIs('merge')).toBe('upper')
    expect(mineIs(undefined)).toBe('upper')
  })
})
