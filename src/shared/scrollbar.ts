/*
 * The look of the scrollbars (M8-10), the same in light and dark and on every system. The colours
 * are the tokens `--scrollbar-*` of globals.css; the editor (Monaco) and the terminal (xterm) draw
 * their own scrollbars and take the values from here. A test checks that both agree.
 */

/** The width of a scrollbar in pixels (the handle is drawn with a little gap to the edge). */
export const SCROLLBAR_SIZE = 10

export interface ScrollbarColors {
  thumb: string
  hover: string
  active: string
}

export const SCROLLBAR_COLORS: Record<'dark' | 'light', ScrollbarColors> = {
  dark: { thumb: '#8b93a159', hover: '#8b93a18c', active: '#8b93a1b3' },
  light: { thumb: '#5b636e66', hover: '#5b636e99', active: '#5b636ebf' },
}

/** The scrollbar colours of an xterm theme. */
export function terminalScrollbar(theme: 'dark' | 'light') {
  const colors = SCROLLBAR_COLORS[theme]
  return {
    scrollbarSliderBackground: colors.thumb,
    scrollbarSliderHoverBackground: colors.hover,
    scrollbarSliderActiveBackground: colors.active,
  }
}
