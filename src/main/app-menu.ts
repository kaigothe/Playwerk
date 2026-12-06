import type { MenuItemConstructorOptions } from 'electron'

export interface AppMenuLabels {
  terminal: string
  disconnect: string
  disconnectAll: string
  noConnections: string
}

export const appMenuLabels = (language: 'de' | 'en'): AppMenuLabels =>
  language === 'de'
    ? {
        terminal: 'Terminal',
        disconnect: 'Verbindung trennen',
        disconnectAll: 'Alle Verbindungen trennen',
        noConnections: 'Keine Verbindungen',
      }
    : {
        terminal: 'Terminal',
        disconnect: 'Disconnect',
        disconnectAll: 'Disconnect all',
        noConnections: 'No connections',
      }

/** The "Terminal" menu: end the connection to one server, or to all of them. */
export function terminalMenu(
  labels: AppMenuLabels,
  connected: string[],
  disconnect: (host?: string) => void,
): MenuItemConstructorOptions {
  const hosts: MenuItemConstructorOptions[] =
    connected.length === 0
      ? [{ label: labels.noConnections, enabled: false }]
      : connected.map((host) => ({
          label: `${labels.disconnect}: ${host}`,
          click: () => disconnect(host),
        }))
  return {
    label: labels.terminal,
    submenu: [
      ...hosts,
      { type: 'separator' },
      {
        label: labels.disconnectAll,
        enabled: connected.length > 0,
        click: () => disconnect(),
      },
    ],
  }
}

/**
 * The application menu: the standard menus (as Electron's default has them, so copy, paste,
 * reload and the developer tools keep working) plus the Terminal menu.
 */
export function appMenuTemplate(
  platform: NodeJS.Platform,
  terminal: MenuItemConstructorOptions,
): MenuItemConstructorOptions[] {
  return [
    ...(platform === 'darwin' ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    terminal,
    { role: 'windowMenu' },
  ]
}
