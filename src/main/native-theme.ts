import { BrowserWindow, nativeTheme } from 'electron'
import { windowBackground, type WindowTheme } from './window-options'

/**
 * Makes the window frame follow the app theme (title bar, scroll bars, menus) instead of the
 * system setting, and keeps the area behind the page in the theme's colour.
 */
export function applyNativeTheme(theme: WindowTheme): void {
  nativeTheme.themeSource = theme
  for (const window of BrowserWindow.getAllWindows()) {
    window.setBackgroundColor(windowBackground(theme))
  }
}
