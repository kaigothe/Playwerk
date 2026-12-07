import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron'
import type { AppNotification } from '@shared/notification'

export interface TrayLabels {
  open: string
  pause: string
  quit: string
  tooltip: string
  /** Heading of the list of the last notifications. */
  recent: string
  noRecent: string
}

export const trayLabels = (language: 'de' | 'en'): TrayLabels =>
  language === 'de'
    ? {
        open: 'Playwerk öffnen',
        pause: 'Hintergrundaufgaben pausieren',
        quit: 'Beenden',
        tooltip: 'Playwerk',
        recent: 'Letzte Benachrichtigungen',
        noRecent: 'Keine Benachrichtigungen',
      }
    : {
        open: 'Open Playwerk',
        pause: 'Pause background tasks',
        quit: 'Quit',
        tooltip: 'Playwerk',
        recent: 'Recent notifications',
        noRecent: 'No notifications',
      }

const MAX_LABEL = 70

const clock = (at: number): string => {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** One entry of the menu for a notification: the time, the title and what it says, cut to one line. */
export function notificationLabel(notification: AppNotification): string {
  const text = [notification.title, notification.body].filter((part) => part !== '').join(': ')
  const line = `${clock(notification.at)}  ${text.replace(/\s+/g, ' ')}`
  return line.length > MAX_LABEL ? `${line.slice(0, MAX_LABEL - 1)}…` : line
}

/** The menu of the tray icon as a template (pure, so that it can be tested). */
export function trayMenuTemplate(
  labels: TrayLabels,
  state: { paused: boolean; recent: readonly AppNotification[] },
  handlers: TrayHandlers,
): MenuItemConstructorOptions[] {
  return [
    { label: labels.open, click: handlers.onOpen },
    { type: 'separator' },
    {
      label: labels.recent,
      submenu:
        state.recent.length === 0
          ? [{ label: labels.noRecent, enabled: false }]
          : state.recent.map((notification) => ({
              label: notificationLabel(notification),
              click: () => handlers.onNotification(notification),
            })),
    },
    { type: 'separator' },
    {
      label: labels.pause,
      type: 'checkbox',
      checked: state.paused,
      click: (item) => handlers.onPause(item.checked),
    },
    { type: 'separator' },
    { label: labels.quit, click: handlers.onQuit },
  ]
}

export interface TrayController {
  setLabels: (labels: TrayLabels) => void
  setPaused: (paused: boolean) => void
  /** The last notifications, newest first, for the menu. */
  setRecent: (recent: readonly AppNotification[]) => void
  destroy: () => void
}

export interface TrayHandlers {
  onOpen: () => void
  onQuit: () => void
  onPause: (paused: boolean) => void
  /** An entry of the list of notifications was chosen. */
  onNotification: (notification: AppNotification) => void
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
  let recent: readonly AppNotification[] = []
  const render = () => {
    tray.setToolTip(labels.tooltip)
    tray.setContextMenu(
      Menu.buildFromTemplate(
        trayMenuTemplate(
          labels,
          { paused, recent },
          {
            ...handlers,
            onPause: (next) => {
              paused = next
              handlers.onPause(next)
            },
          },
        ),
      ),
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
    setRecent: (next) => {
      recent = next
      render()
    },
    destroy: () => tray.destroy(),
  }
}
