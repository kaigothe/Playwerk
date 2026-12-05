import type { BrowserWindowConstructorOptions } from 'electron'

/** Background colour shown before the renderer paints; matches the "Nacht" brand colour. */
export const NIGHT = '#0f1115'
/** Same for the light theme; equals `--background` in globals.css. */
export const DAY = '#ffffff'

export type WindowTheme = 'dark' | 'light'

export function windowBackground(theme: WindowTheme): string {
  return theme === 'light' ? DAY : NIGHT
}

/**
 * Options for the main window. The webPreferences enforce the security rules from
 * docs/DECISIONS.md and must not be loosened.
 */
export function mainWindowOptions(
  preloadPath: string,
  icon?: string,
  theme: WindowTheme = 'dark',
): BrowserWindowConstructorOptions {
  return {
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Playwerk',
    backgroundColor: windowBackground(theme),
    // Linux and Windows show it in the title bar and task bar; macOS takes the bundle's.
    ...(icon !== undefined && { icon }),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // Middle-click must not open new windows (Electronegativity AUXCLICK check).
      disableBlinkFeatures: 'Auxclick',
    },
  }
}
