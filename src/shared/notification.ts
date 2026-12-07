/*
 * Notifications of the app (a full disk, new drift, a finished run): what the tray menu lists
 * and where a click on one takes the window.
 */

/** Where in the window a notification belongs. */
export type NotificationTarget =
  { section: 'run'; tab: 'run' | 'history' | 'drift' } | { section: 'inventory'; host: string }

export interface AppNotification {
  id: number
  title: string
  body: string
  /** Milliseconds since 1970. */
  at: number
  target?: NotificationTarget | undefined
}

export const MAX_RECENT_NOTIFICATIONS = 5
