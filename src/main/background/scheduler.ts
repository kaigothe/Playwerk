/*
 * Runs background tasks (the load measurement, the drift check) at an interval: a task never
 * overlaps with itself, and nothing runs while paused (by the user in the tray, or while the
 * computer sleeps). Timers are injected so tests need no real waiting.
 */

export interface Timers {
  setInterval: (callback: () => void, ms: number) => unknown
  clearInterval: (handle: unknown) => void
}

const realTimers: Timers = {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
}

interface Task {
  name: string
  intervalMs: number
  run: () => Promise<void>
  /** Run once when the task is first armed, not only after the first interval. */
  runAtStart: boolean
  started: boolean
  running: boolean
  handle?: unknown
}

export class BackgroundScheduler {
  private readonly tasks = new Map<string, Task>()
  private started = false
  private userPaused = false
  private asleep = false

  constructor(
    private readonly timers: Timers = realTimers,
    private readonly onError: (name: string, error: unknown) => void = () => undefined,
  ) {}

  /** Adds a task; with the scheduler started and not paused it begins to run at once. */
  register(
    name: string,
    intervalMs: number,
    run: () => Promise<void>,
    options: { runAtStart?: boolean } = {},
  ): void {
    if (this.tasks.has(name)) throw new Error(`The task ${name} is already registered.`)
    const task: Task = {
      name,
      intervalMs,
      run,
      runAtStart: options.runAtStart === true,
      started: false,
      running: false,
    }
    this.tasks.set(name, task)
    if (this.active) this.arm(task)
  }

  get paused(): boolean {
    return this.userPaused || this.asleep
  }

  private get active(): boolean {
    return this.started && !this.paused
  }

  private arm(task: Task): void {
    if (task.handle !== undefined) return
    task.handle = this.timers.setInterval(() => void this.tick(task), task.intervalMs)
    if (task.runAtStart && !task.started) void this.tick(task)
    task.started = true
  }

  private disarm(task: Task): void {
    if (task.handle === undefined) return
    this.timers.clearInterval(task.handle)
    delete task.handle
  }

  /** One run of a task, unless its last run is still going or the scheduler is paused. */
  private async tick(task: Task): Promise<void> {
    if (task.running || this.paused) return
    task.running = true
    try {
      await task.run()
    } catch (error) {
      this.onError(task.name, error)
    } finally {
      task.running = false
    }
  }

  start(): void {
    this.started = true
    if (this.active) for (const task of this.tasks.values()) this.arm(task)
  }

  stop(): void {
    this.started = false
    for (const task of this.tasks.values()) this.disarm(task)
  }

  /** The user's pause (tray menu). */
  setPaused(paused: boolean): void {
    this.userPaused = paused
    this.refresh()
  }

  /** The computer goes to sleep or wakes up (`powerMonitor`). */
  setAsleep(asleep: boolean): void {
    this.asleep = asleep
    this.refresh()
  }

  private refresh(): void {
    for (const task of this.tasks.values()) {
      if (this.active) this.arm(task)
      else this.disarm(task)
    }
  }
}
