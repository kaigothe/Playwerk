import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_HISTORY, useJinjaStore } from './jinja-store'

const ok = (text: string) => ({
  ok: true as const,
  value: { status: 'ok' as const, type: 'string' as const, value: text, text, ms: 3 },
})

beforeEach(() => {
  localStorage.clear()
  useJinjaStore.setState({
    input: '',
    host: '',
    extraVars: '',
    result: undefined,
    history: [],
    variableNames: [],
    running: false,
    error: undefined,
  })
})

describe('jinja store', () => {
  it('evaluates the input with the server and the own values, only what is set', async () => {
    const evaluate = vi.spyOn(window.playwerk.template, 'evaluate').mockResolvedValue(ok('ABC'))
    const store = useJinjaStore.getState()
    store.setInput("'abc' | upper")
    await useJinjaStore.getState().evaluate()
    expect(evaluate).toHaveBeenLastCalledWith({ input: "'abc' | upper" })

    useJinjaStore.setState({ host: 'web01', extraVars: 'a: 1' })
    await useJinjaStore.getState().evaluate()
    expect(evaluate).toHaveBeenLastCalledWith({
      input: "'abc' | upper",
      host: 'web01',
      extraVars: 'a: 1',
    })
    expect(useJinjaStore.getState().result).toMatchObject({ status: 'ok', text: 'ABC' })
  })

  it('does nothing for an empty input', async () => {
    const evaluate = vi.spyOn(window.playwerk.template, 'evaluate').mockResolvedValue(ok('x'))
    useJinjaStore.getState().setInput('   ')
    await useJinjaStore.getState().evaluate()
    expect(evaluate).not.toHaveBeenCalled()
  })

  it('keeps what gave a result in the history, latest first, without doubles and at most 20; a mistake is not kept', async () => {
    vi.spyOn(window.playwerk.template, 'evaluate').mockResolvedValue(ok('x'))
    for (const input of ['a', 'b', 'a']) {
      useJinjaStore.getState().setInput(input)
      await useJinjaStore.getState().evaluate()
    }
    expect(useJinjaStore.getState().history).toEqual(['a', 'b'])
    expect(JSON.parse(localStorage.getItem('playwerk.jinjaHistory')!)).toEqual(['a', 'b'])

    for (let i = 0; i < 30; i++) {
      useJinjaStore.getState().setInput(`e${i}`)
      await useJinjaStore.getState().evaluate()
    }
    expect(useJinjaStore.getState().history).toHaveLength(MAX_HISTORY)

    vi.spyOn(window.playwerk.template, 'evaluate').mockResolvedValue({
      ok: true,
      value: { status: 'error', message: 'x' },
    })
    useJinjaStore.getState().setInput('bad')
    await useJinjaStore.getState().evaluate()
    expect(useJinjaStore.getState().history).not.toContain('bad')
    useJinjaStore.getState().clearHistory()
    expect(useJinjaStore.getState().history).toEqual([])
  })

  it('reads the names of the variables of the chosen server for completion', async () => {
    vi.spyOn(window.playwerk.live, 'host').mockResolvedValue({
      ok: true,
      value: {
        status: 'ok',
        live: { vars: { http_port: 80, app_env: 'dev' }, playVars: {} },
        loadedAt: 'x',
      },
    })
    useJinjaStore.getState().setHost('web01')
    await vi.waitFor(() =>
      expect(useJinjaStore.getState().variableNames).toEqual(['http_port', 'app_env']),
    )
    useJinjaStore.getState().setHost('')
    expect(useJinjaStore.getState().variableNames).toEqual([])
  })

  it('keeps the error code when the call fails', async () => {
    vi.spyOn(window.playwerk.template, 'evaluate').mockResolvedValue({
      ok: false,
      error: { code: 'internal', message: 'x' },
    })
    useJinjaStore.getState().setInput('1')
    await useJinjaStore.getState().evaluate()
    expect(useJinjaStore.getState().error).toBe('internal')
    expect(useJinjaStore.getState().running).toBe(false)
  })
})
