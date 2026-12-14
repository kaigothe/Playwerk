import { terminalScrollbar } from '@shared/scrollbar'

/** The colours of the terminal (xterm), also of the player of recordings; the scrollbar as everywhere. */
export const TERMINAL_DARK = {
  background: '#0f1115',
  foreground: '#e6e6e6',
  cursor: '#e6e6e6',
  ...terminalScrollbar('dark'),
}

export const TERMINAL_LIGHT = {
  background: '#ffffff',
  foreground: '#1b1b1b',
  cursor: '#1b1b1b',
  selectionBackground: '#cfd8ff',
  ...terminalScrollbar('light'),
}
