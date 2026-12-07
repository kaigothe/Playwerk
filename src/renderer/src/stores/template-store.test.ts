import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTemplateStore } from './template-store'

const ok = (text = 'x') => ({
  ok: true as const,
  value: { status: 'ok' as const, text, fromRole: [], ms: 5 },
})

beforeEach(() => {
  useTemplateStore.getState().reset()
  useTemplateStore.setState({ dest: '', extraVars: '', auto: true })
})

describe('template store', () => {
  it('asks for a rendering with the host, the play and the own values; no play or values when there are none', async () => {
    const render = vi.spyOn(window.playwerk.template, 'render').mockResolvedValue(ok())
    const store = useTemplateStore.getState()
    store.setHost('web01')
    await store.render('templates/a.j2')
    expect(render).toHaveBeenLastCalledWith({ path: 'templates/a.j2', host: 'web01' })

    store.setPlayKey('playbooks/site.yml\nWeb play')
    store.setExtraVars('http_port: 1\n')
    await useTemplateStore.getState().render('templates/a.j2')
    expect(render).toHaveBeenLastCalledWith({
      path: 'templates/a.j2',
      host: 'web01',
      play: { playbook: 'playbooks/site.yml', play: 'Web play' },
      extraVars: 'http_port: 1\n',
    })
    expect(useTemplateStore.getState().result).toMatchObject({
      kind: 'render',
      path: 'templates/a.j2',
      host: 'web01',
    })
  })

  it('does nothing without a server, and a difference needs a target on the server too', async () => {
    const render = vi.spyOn(window.playwerk.template, 'render').mockResolvedValue(ok())
    const diff = vi.spyOn(window.playwerk.template, 'diff').mockResolvedValue({
      ok: true,
      value: { status: 'ok', diff: '', changed: false },
    })
    await useTemplateStore.getState().render('a.j2')
    expect(render).not.toHaveBeenCalled()
    useTemplateStore.getState().setHost('web01')
    await useTemplateStore.getState().diff('a.j2')
    expect(diff).not.toHaveBeenCalled()
    useTemplateStore.getState().setDest(' /etc/a.conf ')
    await useTemplateStore.getState().diff('a.j2')
    expect(diff).toHaveBeenCalledWith({ path: 'a.j2', host: 'web01', dest: '/etc/a.conf' })
    expect(useTemplateStore.getState().result).toMatchObject({ kind: 'diff', dest: '/etc/a.conf' })
  })

  it('renders again when the shown template is saved, the same kind as the last run, and only if asked for', async () => {
    const render = vi.spyOn(window.playwerk.template, 'render').mockResolvedValue(ok())
    const diff = vi.spyOn(window.playwerk.template, 'diff').mockResolvedValue({
      ok: true,
      value: { status: 'ok', diff: '', changed: false },
    })
    useTemplateStore.getState().setHost('web01')
    await useTemplateStore.getState().render('a.j2')
    render.mockClear()

    useTemplateStore.getState().fileSaved('other.j2', true)
    useTemplateStore.getState().fileSaved('a.j2', false)
    expect(render).not.toHaveBeenCalled()
    useTemplateStore.getState().setAuto(false)
    useTemplateStore.getState().fileSaved('a.j2', true)
    expect(render).not.toHaveBeenCalled()

    useTemplateStore.getState().setAuto(true)
    useTemplateStore.getState().fileSaved('a.j2', true)
    await vi.waitFor(() => expect(render).toHaveBeenCalledOnce())

    useTemplateStore.getState().setDest('/etc/a')
    await useTemplateStore.getState().diff('a.j2')
    render.mockClear()
    useTemplateStore.getState().fileSaved('a.j2', true)
    await vi.waitFor(() => expect(diff).toHaveBeenCalledTimes(2))
    expect(render).not.toHaveBeenCalled()
  })

  it('asks for the plays and targets of a template only once', async () => {
    const context = vi.spyOn(window.playwerk.template, 'context').mockResolvedValue({
      ok: true,
      value: { plays: [{ playbook: 'p.yml', play: 'P' }], dests: ['/etc/x'] },
    })
    await useTemplateStore.getState().loadContext('a.j2')
    await useTemplateStore.getState().loadContext('a.j2')
    expect(context).toHaveBeenCalledOnce()
    expect(useTemplateStore.getState().contexts['a.j2']?.dests).toEqual(['/etc/x'])
  })

  it('keeps the error code when the call itself fails', async () => {
    vi.spyOn(window.playwerk.template, 'render').mockResolvedValue({
      ok: false,
      error: { code: 'internal', message: 'x' },
    })
    useTemplateStore.getState().setHost('web01')
    await useTemplateStore.getState().render('a.j2')
    expect(useTemplateStore.getState().error).toBe('internal')
    expect(useTemplateStore.getState().running).toBeUndefined()
  })
})
