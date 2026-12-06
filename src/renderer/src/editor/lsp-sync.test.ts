import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { documentChanged, documentClosed, documentOpened, documentSaved, flush } from './lsp-sync'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const lsp = () => window.playwerk.lsp

describe('lsp-sync', () => {
  it('tells the server about an opened and a closed document', () => {
    const open = vi.spyOn(lsp(), 'openDocument')
    const close = vi.spyOn(lsp(), 'closeDocument')
    documentOpened('a.yml', 'text', 3)
    expect(open).toHaveBeenCalledWith({ path: 'a.yml', text: 'text', version: 3 })
    documentClosed('a.yml')
    expect(close).toHaveBeenCalledWith({ path: 'a.yml' })
  })

  it('tells the server a file was saved, after the text it was saved from', () => {
    const calls: string[] = []
    vi.spyOn(lsp(), 'changeDocument').mockImplementation(() => {
      calls.push('change')
      return Promise.resolve({ ok: true, value: undefined })
    })
    vi.spyOn(lsp(), 'saveDocument').mockImplementation(() => {
      calls.push('save')
      return Promise.resolve({ ok: true, value: undefined })
    })
    documentChanged('a.yml', () => ({ text: 'x', version: 2 }))
    documentSaved('a.yml')
    expect(calls).toEqual(['change', 'save'])
  })

  it('sends a change after a pause, and only the last of many', () => {
    const change = vi.spyOn(lsp(), 'changeDocument')
    let text = 'a'
    for (let i = 0; i < 20; i++) {
      text += 'b'
      documentChanged('a.yml', () => ({ text, version: i }))
      vi.advanceTimersByTime(50)
    }
    expect(change).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(change).toHaveBeenCalledOnce()
    expect(change).toHaveBeenCalledWith({ path: 'a.yml', text: 'a' + 'b'.repeat(20), version: 19 })
  })

  it('reads the text when it sends, not when the change was noticed', () => {
    const change = vi.spyOn(lsp(), 'changeDocument')
    let text = 'first'
    documentChanged('a.yml', () => ({ text, version: 1 }))
    text = 'second'
    vi.advanceTimersByTime(300)
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ text: 'second' }))
  })

  it('keeps the files apart', () => {
    const change = vi.spyOn(lsp(), 'changeDocument')
    documentChanged('a.yml', () => ({ text: 'a', version: 1 }))
    documentChanged('b.yml', () => ({ text: 'b', version: 1 }))
    vi.advanceTimersByTime(300)
    expect(change.mock.calls.map(([call]) => call.path).sort()).toEqual(['a.yml', 'b.yml'])
  })

  it('sends a waiting change at once on flush, and not twice', () => {
    const change = vi.spyOn(lsp(), 'changeDocument')
    documentChanged('a.yml', () => ({ text: 'now', version: 2 }))
    flush('a.yml')
    expect(change).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(500)
    expect(change).toHaveBeenCalledOnce()
    flush('a.yml') // nothing waiting
    expect(change).toHaveBeenCalledOnce()
  })

  it('sends a waiting change before a document is opened again, so an older text never overtakes a newer', () => {
    const calls: string[] = []
    vi.spyOn(lsp(), 'changeDocument').mockImplementation(() => {
      calls.push('change')
      return Promise.resolve({ ok: true, value: undefined })
    })
    vi.spyOn(lsp(), 'openDocument').mockImplementation(() => {
      calls.push('open')
      return Promise.resolve({ ok: true, value: undefined })
    })
    documentChanged('a.yml', () => ({ text: 'x', version: 2 }))
    documentOpened('a.yml', 'x', 2)
    expect(calls).toEqual(['change', 'open'])
  })

  it('does not send a change for a document that was closed meanwhile', () => {
    const change = vi.spyOn(lsp(), 'changeDocument')
    documentChanged('a.yml', () => ({ text: 'a', version: 1 }))
    documentClosed('a.yml')
    vi.advanceTimersByTime(500)
    expect(change).not.toHaveBeenCalled()
  })

  it('does not send when the document has gone by the time the pause is over', () => {
    const change = vi.spyOn(lsp(), 'changeDocument')
    documentChanged('a.yml', () => undefined)
    vi.advanceTimersByTime(300)
    expect(change).not.toHaveBeenCalled()
  })

  it('keeps going when the main process refuses', async () => {
    vi.useRealTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(lsp(), 'openDocument').mockResolvedValue({
      ok: false,
      error: { code: 'internal', message: 'x' },
    })
    expect(() => documentOpened('a.yml', 't', 1)).not.toThrow()
    await Promise.resolve()
  })
})
