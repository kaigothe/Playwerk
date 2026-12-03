import { describe, expect, it, vi } from 'vitest'
import { LspClient, LspError, type Transport } from './client'
import { createMessageReader, encodeMessage } from './jsonrpc'

/** A transport whose "server" is the test: it sees what the client writes and answers by hand. */
function fakeServer() {
  const received: { id?: number; method?: string; params?: unknown; result?: unknown }[] = []
  let deliver: (chunk: Buffer) => void = () => undefined
  let close: (reason: string) => void = () => undefined
  const reader = createMessageReader((message) => received.push(message as never))

  const transport: Transport = {
    write: (data) => reader.push(data),
    onData: (listener) => (deliver = listener),
    onClose: (listener) => (close = listener),
  }
  return {
    transport,
    received,
    send: (message: unknown) => deliver(encodeMessage(message)),
    close: (reason = 'exited') => close(reason),
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('requests', () => {
  it('sends a request and resolves with the result of the answer with the same id', async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const answer = client.request('textDocument/hover', { a: 1 })

    expect(server.received[0]).toMatchObject({
      jsonrpc: '2.0',
      method: 'textDocument/hover',
      params: { a: 1 },
    })
    server.send({ jsonrpc: '2.0', id: server.received[0]!.id, result: { contents: 'x' } })
    expect(await answer).toEqual({ contents: 'x' })
  })

  it('keeps several requests apart, whatever order the answers come in', async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const first = client.request('a', {})
    const second = client.request('b', {})
    server.send({ jsonrpc: '2.0', id: server.received[1]!.id, result: 'second' })
    server.send({ jsonrpc: '2.0', id: server.received[0]!.id, result: 'first' })
    expect(await Promise.all([first, second])).toEqual(['first', 'second'])
  })

  it("rejects with the server's error message and code", async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const answer = client.request('x', {})
    server.send({
      jsonrpc: '2.0',
      id: server.received[0]!.id,
      error: { code: -32601, message: 'no such method' },
    })
    await expect(answer).rejects.toMatchObject({
      name: 'LspError',
      message: 'no such method',
      code: -32601,
    })
  })

  it('rejects when the server does not answer in time', async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    await expect(client.request('slow', {}, { timeoutMs: 30 })).rejects.toThrow(
      'slow timed out after 30 ms',
    )
  })

  it('ignores an answer that comes after the timeout', async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const answer = client.request('slow', {}, { timeoutMs: 20 })
    await expect(answer).rejects.toBeInstanceOf(LspError)
    expect(() =>
      server.send({ jsonrpc: '2.0', id: server.received[0]!.id, result: 1 }),
    ).not.toThrow()
  })

  it('cancels a request on abort, and tells the server', async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const abort = new AbortController()
    const answer = client.request('x', {}, { signal: abort.signal })
    const id = server.received[0]!.id
    abort.abort()
    await expect(answer).rejects.toThrow('was cancelled')
    expect(server.received[1]).toMatchObject({ method: '$/cancelRequest', params: { id } })
  })

  it('does not even send a request that was already aborted', async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const abort = new AbortController()
    abort.abort()
    await expect(client.request('x', {}, { signal: abort.signal })).rejects.toThrow('cancelled')
    expect(server.received).toEqual([])
  })

  it('fails every pending request when the connection ends, and refuses new ones', async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const pending = [client.request('a', {}), client.request('b', {})]
    server.close('exit code 1')
    for (const request of pending)
      await expect(request).rejects.toThrow('The language server stopped: exit code 1')
    await expect(client.request('c', {})).rejects.toThrow('not running')
    expect(client.isClosed).toBe(true)
  })
})

describe('notifications', () => {
  it('sends a notification without an id', () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    client.notify('textDocument/didOpen', { x: 1 })
    expect(server.received[0]).toEqual({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: { x: 1 },
    })
  })

  it('passes notifications of the server to all handlers of that method', () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const first = vi.fn()
    const second = vi.fn()
    client.onNotification('textDocument/publishDiagnostics', first)
    client.onNotification('textDocument/publishDiagnostics', second)
    server.send({
      jsonrpc: '2.0',
      method: 'textDocument/publishDiagnostics',
      params: { uri: 'file:///a' },
    })
    server.send({ jsonrpc: '2.0', method: 'something/else', params: {} })
    expect(first).toHaveBeenCalledWith({ uri: 'file:///a' })
    expect(second).toHaveBeenCalledOnce()
  })

  it('keeps going when a handler throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const after = vi.fn()
    client.onNotification('n', () => {
      throw new Error('boom')
    })
    client.onNotification('n', after)
    server.send({ jsonrpc: '2.0', method: 'n', params: 1 })
    expect(after).toHaveBeenCalled()
  })

  it('writes nothing once closed', () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    server.close()
    client.notify('x', {})
    expect(server.received).toEqual([])
  })
})

describe('requests of the server', () => {
  it('answers with what the handler returns, also asynchronously', async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    client.onRequest('workspace/configuration', async (params) => [{ echoed: params }])
    server.send({
      jsonrpc: '2.0',
      id: 9,
      method: 'workspace/configuration',
      params: { items: [1] },
    })
    await tick()
    expect(server.received[0]).toEqual({
      jsonrpc: '2.0',
      id: 9,
      result: [{ echoed: { items: [1] } }],
    })
  })

  it('answers null to a request nobody handles, so the server does not wait forever', async () => {
    const server = fakeServer()
    new LspClient(server.transport)
    server.send({ jsonrpc: '2.0', id: 3, method: 'window/workDoneProgress/create', params: {} })
    await tick()
    expect(server.received[0]).toEqual({ jsonrpc: '2.0', id: 3, result: null })
  })

  it('answers with an error when the handler fails', async () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    client.onRequest('x', () => {
      throw new Error('cannot')
    })
    server.send({ jsonrpc: '2.0', id: 4, method: 'x', params: {} })
    await tick()
    expect(server.received[0]).toMatchObject({ id: 4, error: { code: -32603, message: 'cannot' } })
  })
})

describe('closing', () => {
  it('tells the listeners once, with the reason', () => {
    const server = fakeServer()
    const client = new LspClient(server.transport)
    const listener = vi.fn()
    client.onClose(listener)
    server.close('killed')
    server.close('again')
    client.dispose()
    expect(listener).toHaveBeenCalledOnce()
    expect(listener).toHaveBeenCalledWith('killed')
  })
})
