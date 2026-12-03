import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { StreamControlMessage, StreamMessage } from '@shared/ipc/contract'
import type { Logger } from '../log'
import { IpcFailure } from './failure'
import { startStream, type StreamPort } from './stream'

const silent: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined }

/** In-memory port: records what the main side sends and lets the test act as the renderer. */
function fakePort() {
  const sent: StreamMessage<unknown>[] = []
  let control: ((message: StreamControlMessage) => void) | undefined
  let onClose: (() => void) | undefined
  let closed = false
  const port: StreamPort = {
    postMessage: (message) => {
      if (!closed) sent.push(message)
    },
    close: () => {
      closed = true
    },
    onControl: (listener) => {
      control = listener
    },
    onClose: (listener) => {
      onClose = listener
    },
  }
  return {
    port,
    sent,
    isClosed: () => closed,
    cancel: () => control?.({ type: 'cancel' }),
    rendererClosed: () => onClose?.(),
  }
}

const schema = z.object({ count: z.int().min(1).max(10) })

describe('startStream', () => {
  it('sends every event, then end, then closes the port', async () => {
    const fake = fakePort()
    const result = await startStream(
      'test.count',
      schema,
      async ({ count }, sink) => {
        for (let i = 1; i <= count; i++) sink.next(i)
      },
      { count: 3 },
      () => fake.port,
      silent,
    )

    expect(result).toEqual({ ok: true, value: undefined })
    await vi.waitFor(() => expect(fake.isClosed()).toBe(true))
    expect(fake.sent).toEqual([
      { type: 'data', data: 1 },
      { type: 'data', data: 2 },
      { type: 'data', data: 3 },
      { type: 'end' },
    ])
  })

  it('rejects invalid input without opening a port', async () => {
    const openPort = vi.fn(() => fakePort().port)
    const impl = vi.fn(async () => undefined)

    const result = await startStream('test.count', schema, impl, { count: 99 }, openPort, silent)

    expect(!result.ok && result.error.code).toBe('invalid-input')
    expect(openPort).not.toHaveBeenCalled()
    expect(impl).not.toHaveBeenCalled()
  })

  it('aborts the implementation when the renderer cancels', async () => {
    const fake = fakePort()
    let signal: AbortSignal | undefined

    await startStream(
      'test.endless',
      z.undefined(),
      async (_input, sink, abortSignal) => {
        signal = abortSignal
        for (let i = 0; !abortSignal.aborted; i++) {
          sink.next(i)
          await sleep(5)
        }
      },
      undefined,
      () => fake.port,
      silent,
    )

    await vi.waitFor(() => expect(fake.sent.length).toBeGreaterThanOrEqual(2))
    fake.cancel()

    expect(signal?.aborted).toBe(true)
    expect(fake.isClosed()).toBe(true)
    expect(fake.sent.some((message) => message.type === 'end')).toBe(false)
  })

  it('aborts the implementation when the renderer closes the port', async () => {
    const fake = fakePort()
    let signal: AbortSignal | undefined

    await startStream(
      'test.endless',
      z.undefined(),
      async (_input, _sink, abortSignal) => {
        signal = abortSignal
        await sleep(1_000, undefined, { signal: abortSignal }).catch(() => undefined)
      },
      undefined,
      () => fake.port,
      silent,
    )
    fake.rendererClosed()

    expect(signal?.aborted).toBe(true)
  })

  it('ends with the error code of an IpcFailure', async () => {
    const fake = fakePort()

    await startStream(
      'test.fail',
      z.undefined(),
      async (_input, sink) => {
        sink.next('first')
        throw new IpcFailure('unavailable', 'ansible-playbook not found')
      },
      undefined,
      () => fake.port,
      silent,
    )

    await vi.waitFor(() => expect(fake.isClosed()).toBe(true))
    expect(fake.sent).toEqual([
      { type: 'data', data: 'first' },
      { type: 'error', error: { code: 'unavailable', message: 'ansible-playbook not found' } },
    ])
  })
})
