import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostVariablesResult } from '@shared/project-model/query'
import { useVariablesStore } from './variables-store'

const answer = (marker: string): HostVariablesResult => ({ status: 'failed', message: marker })
const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })

describe('variables store in the background (M8-06)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useVariablesStore.setState({
      host: undefined,
      result: undefined,
      loading: false,
      selected: undefined,
      search: '',
      forProject: undefined,
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('reads the chosen host again after a change, and keeps selection, search and live values', async () => {
    const host = vi.spyOn(window.playwerk.model, 'host').mockImplementation(() => ok(answer('v1')))
    await useVariablesStore.getState().choose('h1')
    useVariablesStore.setState({ selected: 'nginx_port', search: 'ngi', onlyOverridden: true })
    host.mockImplementation(() => ok(answer('v2')))

    await useVariablesStore.getState().refreshQuiet()
    const state = useVariablesStore.getState()
    expect(state.result).toEqual(answer('v2'))
    expect(state.selected).toBe('nginx_port')
    expect(state.search).toBe('ngi')
    expect(state.onlyOverridden).toBe(true)
    expect(state.loading).toBe(false)
  })

  it('does one read for a burst of changes, and none when no host is chosen', async () => {
    const host = vi.spyOn(window.playwerk.model, 'host').mockImplementation(() => ok(answer('v1')))
    useVariablesStore.getState().scheduleRefresh()
    await vi.advanceTimersByTimeAsync(2000)
    expect(host).not.toHaveBeenCalled()

    await useVariablesStore.getState().choose('h1')
    host.mockClear()
    for (let i = 0; i < 5; i++) {
      useVariablesStore.getState().scheduleRefresh()
      await vi.advanceTimersByTimeAsync(100)
    }
    expect(host).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(600)
    expect(host).toHaveBeenCalledOnce()
  })

  it('drops an answer for a host that is no longer the chosen one', async () => {
    let release!: () => void
    const slow = new Promise<void>((resolve) => (release = resolve))
    const host = vi
      .spyOn(window.playwerk.model, 'host')
      .mockImplementationOnce(() => ok(answer('first')))
      .mockImplementationOnce(() => slow.then(() => ({ ok: true as const, value: answer('old') })))
      .mockImplementation(() => ok(answer('second')))
    await useVariablesStore.getState().choose('h1')
    const refreshing = useVariablesStore.getState().refreshQuiet()
    await useVariablesStore.getState().choose('h2')
    release()
    await refreshing
    expect(host).toHaveBeenCalledTimes(3)
    expect(useVariablesStore.getState().host).toBe('h2')
    expect(useVariablesStore.getState().result).toEqual(answer('second'))
  })

  it('asks no server: the live values and the facts stay as they were', async () => {
    vi.spyOn(window.playwerk.model, 'host').mockImplementation(() => ok(answer('v1')))
    const live = vi.spyOn(window.playwerk.live, 'host')
    const facts = vi.spyOn(window.playwerk.live, 'facts')
    await useVariablesStore.getState().choose('h1')
    await useVariablesStore.getState().refreshQuiet()
    useVariablesStore.getState().scheduleRefresh()
    await vi.advanceTimersByTimeAsync(1000)
    expect(live).not.toHaveBeenCalled()
    expect(facts).not.toHaveBeenCalled()
  })
})
