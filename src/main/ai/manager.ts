import type { AiModelStatus } from '@shared/ai'
import { ModelError, type ModelStore } from './store'

/*
 * The model on disk as a whole: whether it is there, the download in the background with its
 * progress, stopping it, deleting the model. The window follows `status`.
 */

export interface ModelManagerDeps {
  store: ModelStore
  /** Ends the process that holds the model (before the files go). */
  stopWorker: () => void
  /** The AI search is switched on. */
  enabled: () => Promise<boolean>
  /** The download was started by itself once before. */
  offered: () => Promise<boolean>
  markOffered: () => Promise<void>
}

export class ModelManager {
  private current: AiModelStatus
  private controller: AbortController | undefined
  private done: Promise<void> | undefined
  private readonly listeners = new Set<(status: AiModelStatus) => void>()
  private lastEmit = 0

  constructor(private readonly deps: ModelManagerDeps) {
    this.current = { state: 'absent', doneBytes: 0, totalBytes: 0, dir: '' }
  }

  status(): AiModelStatus {
    return this.current
  }

  onStatus(listener: (status: AiModelStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(next: AiModelStatus): void {
    this.current = next
    for (const listener of this.listeners) listener(next)
  }

  /** Looks at the disk (not while a download runs). */
  async refresh(): Promise<AiModelStatus> {
    if (this.controller) return this.current
    const found = await this.deps.store.state()
    this.set({
      state: found.state,
      doneBytes: found.doneBytes,
      totalBytes: found.totalBytes,
      dir: this.deps.store.dir,
    })
    return this.current
  }

  /** Starts the download in the background (what is there is kept); nothing when one runs or the model is ready. */
  async start(): Promise<AiModelStatus> {
    await this.refresh()
    if (this.controller || this.current.state === 'ready') return this.current
    const controller = new AbortController()
    this.controller = controller
    this.set({ ...this.current, state: 'downloading' })
    this.done = (async () => {
      try {
        await this.deps.store.download((progress) => {
          // The window needs no more than a few updates per second.
          const now = Date.now()
          if (now - this.lastEmit < 200 && progress.doneBytes < progress.totalBytes) return
          this.lastEmit = now
          this.set({
            state: 'downloading',
            doneBytes: progress.doneBytes,
            totalBytes: progress.totalBytes,
            dir: this.deps.store.dir,
          })
        }, controller.signal)
        this.controller = undefined
        await this.refresh()
      } catch (error) {
        this.controller = undefined
        const failure = error instanceof ModelError ? error : undefined
        await this.refresh()
        // A stopped download is no failure: the part stays and the state says "partial".
        if (failure && failure.code !== 'aborted')
          this.set({
            ...this.current,
            state: 'failed',
            error: failure.code,
            message: failure.message,
          })
        else if (!failure)
          this.set({
            ...this.current,
            state: 'failed',
            error: 'disk',
            message: (error as Error).message,
          })
      }
    })()
    return this.current
  }

  /** Stops a running download (what arrived stays, the next start goes on). */
  async cancel(): Promise<AiModelStatus> {
    this.controller?.abort()
    await this.done
    return this.current
  }

  /** The first opening of the module explorer: starts the download once, if the search is on. */
  async ensure(): Promise<AiModelStatus> {
    await this.refresh()
    if (this.controller || this.current.state === 'ready') return this.current
    if (!(await this.deps.enabled()) || (await this.deps.offered())) return this.current
    await this.deps.markOffered()
    return this.start()
  }

  /** Deletes the model (the process holding it ends first) and what is left of a download. */
  async remove(): Promise<AiModelStatus> {
    await this.cancel()
    this.deps.stopWorker()
    await this.deps.store.remove()
    this.controller = undefined
    return this.refresh()
  }
}
