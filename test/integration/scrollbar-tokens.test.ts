import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCROLLBAR_COLORS, SCROLLBAR_SIZE } from '../../src/shared/scrollbar'

const css = readFileSync(
  resolve(import.meta.dirname, '../../src/renderer/src/styles/globals.css'),
  'utf8',
)

/** The declarations of the block that starts with the selector (`:root`, `.dark`). */
function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  return css.slice(start, css.indexOf('}', start))
}
const token = (blockText: string, name: string) =>
  new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6,8})`).exec(blockText)?.[1]?.toLowerCase()

describe('scrollbar tokens (M8-10)', () => {
  it('are the same in globals.css as in the constants the editor and the terminal use', () => {
    for (const [theme, selector] of [
      ['light', ':root'],
      ['dark', '.dark'],
    ] as const) {
      const text = block(selector)
      expect(token(text, 'scrollbar-thumb')).toBe(SCROLLBAR_COLORS[theme].thumb)
      expect(token(text, 'scrollbar-thumb-hover')).toBe(SCROLLBAR_COLORS[theme].hover)
      expect(token(text, 'scrollbar-thumb-active')).toBe(SCROLLBAR_COLORS[theme].active)
    }
    expect(css).toContain(`--scrollbar-size: ${SCROLLBAR_SIZE}px`)
  })

  it('does not use scrollbar-color or scrollbar-width, which switch the webkit rules off', () => {
    expect(css).not.toMatch(/scrollbar-color\s*:/)
    expect(css).not.toMatch(/scrollbar-width\s*:/)
  })
})
