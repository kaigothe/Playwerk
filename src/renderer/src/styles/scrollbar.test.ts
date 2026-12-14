import { describe, expect, it } from 'vitest'
import { darkTheme, lightTheme } from '../editor/themes'
import { SCROLLBAR_COLORS } from '@shared/scrollbar'
import { TERMINAL_DARK, TERMINAL_LIGHT } from './terminal-theme'

describe('scrollbars (M8-10)', () => {
  it('has the Monaco themes use the same colours', () => {
    for (const [theme, data] of [
      ['dark', darkTheme],
      ['light', lightTheme],
    ] as const) {
      expect(data.colors['scrollbarSlider.background']).toBe(SCROLLBAR_COLORS[theme].thumb)
      expect(data.colors['scrollbarSlider.hoverBackground']).toBe(SCROLLBAR_COLORS[theme].hover)
      expect(data.colors['scrollbarSlider.activeBackground']).toBe(SCROLLBAR_COLORS[theme].active)
    }
  })

  it('has the terminal themes (xterm) use the same colours', () => {
    for (const [theme, data] of [
      ['dark', TERMINAL_DARK],
      ['light', TERMINAL_LIGHT],
    ] as const) {
      expect(data.scrollbarSliderBackground).toBe(SCROLLBAR_COLORS[theme].thumb)
      expect(data.scrollbarSliderHoverBackground).toBe(SCROLLBAR_COLORS[theme].hover)
      expect(data.scrollbarSliderActiveBackground).toBe(SCROLLBAR_COLORS[theme].active)
    }
  })
})
