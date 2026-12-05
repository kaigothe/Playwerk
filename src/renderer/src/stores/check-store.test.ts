import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckResult } from '@shared/check'
import { useCheckStore } from './check-store'

const ok = (): CheckResult => ({ status: 'ok', findings: [] }) as CheckResult

beforeEach(() => {
  useCheckStore.setState(useCheckStore.getInitialState(), true)
})

describe('the check store', () => {
  it('runs a check asked for during another one right after it, and only the newest of several', async () => {
    let release!: () => void
    const first = new Promise<void>((resolve) => (release = resolve))
    const lint = vi
      .spyOn(window.playwerk.check, 'lint')
      .mockImplementationOnce(async () => {
        await first
        return { ok: true, value: ok() }
      })
      .mockResolvedValue({ ok: true, value: ok() })

    const running = useCheckStore.getState().lint('a.yml')
    expect(useCheckStore.getState().running).toBe('lint')
    expect(useCheckStore.getState().runningTarget).toBe('a.yml')
    // Two saves while it runs: only the last one is kept.
    void useCheckStore.getState().lint('a.yml')
    void useCheckStore.getState().lint('b.yml')
    expect(lint).toHaveBeenCalledTimes(1)
    release()
    await running
    await vi.waitFor(() => expect(lint).toHaveBeenCalledTimes(2))
    expect(lint).toHaveBeenLastCalledWith({ target: 'b.yml' })
    await vi.waitFor(() => expect(useCheckStore.getState().running).toBeUndefined())
    expect(useCheckStore.getState().target.lint).toBe('b.yml')
  })
})
