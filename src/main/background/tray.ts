import { Menu, nativeImage, Tray } from 'electron'

export interface TrayLabels {
  open: string
  pause: string
  quit: string
  tooltip: string
}

export const trayLabels = (language: 'de' | 'en'): TrayLabels =>
  language === 'de'
    ? {
        open: 'Playwerk öffnen',
        pause: 'Hintergrundaufgaben pausieren',
        quit: 'Beenden',
        tooltip: 'Playwerk',
      }
    : { open: 'Open Playwerk', pause: 'Pause background tasks', quit: 'Quit', tooltip: 'Playwerk' }

export interface TrayController {
  setLabels: (labels: TrayLabels) => void
  setPaused: (paused: boolean) => void
  destroy: () => void
}

export interface TrayHandlers {
  onOpen: () => void
  onQuit: () => void
  onPause: (paused: boolean) => void
}

/**
 * The tray icon with its menu. Returns undefined where the system has no tray (then the app
 * quits with its last window, as it did before).
 */
export function createTray(
  iconPath: string,
  initial: TrayLabels,
  handlers: TrayHandlers,
): TrayController | undefined {
  let tray: Tray
  try {
    const size = process.platform === 'darwin' ? 18 : 22
    const icon = nativeImage.createFromPath(iconPath).resize({ width: size, height: size })
    if (icon.isEmpty()) return undefined
    tray = new Tray(icon)
  } catch {
    return undefined
  }
  let labels = initial
  let paused = false
  const render = () => {
    tray.setToolTip(labels.tooltip)
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: labels.open, click: handlers.onOpen },
        { type: 'separator' },
        {
          label: labels.pause,
          type: 'checkbox',
          checked: paused,
          click: (item) => {
            paused = item.checked
            handlers.onPause(paused)
          },
        },
        { type: 'separator' },
        { label: labels.quit, click: handlers.onQuit },
      ]),
    )
  }
  render()
  // A click opens the window (Windows and Linux; macOS shows the menu).
  tray.on('click', handlers.onOpen)
  return {
    setLabels: (next) => {
      labels = next
      render()
    },
    setPaused: (next) => {
      paused = next
      render()
    },
    destroy: () => tray.destroy(),
  }
}
