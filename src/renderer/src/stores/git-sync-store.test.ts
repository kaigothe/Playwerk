import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitSyncStore } from './git-sync-store'

type Handlers = { onData: (e: unknown) => void; onEnd?: () => void; onError?: (e: unknown) => void }

beforeEach(() => useGitSyncStore.getState().reset())

describe('git sync store', () => {
  it('shows progress while a fetch runs and remembers when it ended', async () => {
    let handlers: Handlers | undefined
    vi.spyOn(window.playwerk.git, 'fetch').mockImplementation(((_: unknown, h: Handlers) => {
      handlers = h
      return () => undefined
    }) as never)
    const done = useGitSyncStore.getState().run('fetch')
    handlers?.onData({ type: 'progress', progress: { phase: 'Receiving objects', percent: 40 } })
    expect(useGitSyncStore.getState().running?.progress?.percent).toBe(40)
    // A second start while one runs is ignored.
    await useGitSyncStore.getState().run('fetch')
    handlers?.onEnd?.()
    await done
    expect(useGitSyncStore.getState().running).toBeUndefined()
    expect(useGitSyncStore.getState().lastFetch).toBeTypeOf('number')
  })

  it('asks to park when the pull finds open changes, and reports other failures', async () => {
    let handlers: Handlers | undefined
    vi.spyOn(window.playwerk.git, 'pull').mockImplementation(((_: unknown, h: Handlers) => {
      handlers = h
      return () => undefined
    }) as never)
    const first = useGitSyncStore.getState().run('pull')
    handlers?.onError?.({ code: 'invalid-input', message: 'dirty: There are uncommitted changes.' })
    handlers?.onEnd?.()
    await first
    expect(useGitSyncStore.getState().askPark).toBe(true)
    expect(useGitSyncStore.getState().failure).toBeUndefined()
    const second = useGitSyncStore.getState().run('pull', { park: true })
    handlers?.onError?.({ code: 'internal', message: 'unreachable: Could not resolve host' })
    await second
    expect(useGitSyncStore.getState().failure?.error.code).toBe('unreachable')
  })
})
