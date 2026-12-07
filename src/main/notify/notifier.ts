import {
  MAX_RECENT_NOTIFICATIONS,
  type AppNotification,
  type NotificationTarget,
} from '@shared/notification'

/*
 * The one place the app tells the user something from the background. A notification is shown by
 * the system, kept for the tray menu (the last few), and can take the window to the place it is
 * about: a click in the menu or on the system notification asks the window to go there.
 */

export interface NotifierDeps {
  /** Shows it to the user (a system notification); `activate` is for its click. */
  show: (notification: AppNotification, activate: () => void) => void
  /** Somebody is looking at the window. */
  focused: () => boolean
  now?: () => number
}

/** More than the menu shows, so that a quiet period does not empty it at once. */
const KEPT = 20

export interface NotifyInput {
  title: string
  body: string
  target?: NotificationTarget | undefined
  /** Only when nobody looks at the window (a run that ends in front of the user's eyes needs no notice). */
  onlyUnfocused?: boolean
}

export class Notifier {
  private items: AppNotification[] = []
  private counter = 0
  private readonly changeListeners = new Set<(items: AppNotification[]) => void>()
  private readonly navigationListeners = new Set<(target: NotificationTarget) => void>()
  /** A target that was asked for while no window listened (it opens only after the click). */
  private pending: NotificationTarget | undefined
  private bringForward: () => void = () => undefined

  constructor(private readonly deps: NotifierDeps) {}

  notify(input: NotifyInput): void {
    if (input.onlyUnfocused && this.deps.focused()) return
    const notification: AppNotification = {
      id: ++this.counter,
      title: input.title,
      body: input.body,
      at: this.deps.now?.() ?? Date.now(),
      target: input.target,
    }
    this.items = [notification, ...this.items].slice(0, KEPT)
    for (const listener of this.changeListeners) listener(this.recent())
    this.deps.show(notification, () => this.activate(notification))
  }

  /** The last notifications, newest first. */
  recent(limit = MAX_RECENT_NOTIFICATIONS): AppNotification[] {
    return this.items.slice(0, limit)
  }

  onChange(listener: (items: AppNotification[]) => void): () => void {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  /** What brings the window to the front (set by the app: the window may not exist yet). */
  setBringForward(handler: () => void): void {
    this.bringForward = handler
  }

  /** The user chose a notification: the window comes forward and goes to its place. */
  activate(notification: AppNotification): void {
    this.bringForward()
    const target = notification.target
    if (!target) return
    if (this.navigationListeners.size === 0) this.pending = target
    else for (const listener of this.navigationListeners) listener(target)
  }

  /** The window listens for where to go; a request made before it listened is handed over at once. */
  onNavigate(listener: (target: NotificationTarget) => void): () => void {
    this.navigationListeners.add(listener)
    if (this.pending) {
      const target = this.pending
      this.pending = undefined
      listener(target)
    }
    return () => this.navigationListeners.delete(listener)
  }
}
