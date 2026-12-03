import type { z } from 'zod'
import type {
  IpcResult,
  StreamControlMessage,
  StreamMessage,
  StreamSink,
} from '@shared/ipc/contract'
import { log as defaultLog, type Logger } from '../log'
import { IpcFailure, toIpcError } from './failure'
import { describeInvalidInput } from './procedure'

/** The part of Electron's MessagePortMain a stream needs; lets tests use a fake port. */
export interface StreamPort {
  postMessage: (message: StreamMessage<unknown>) => void
  close: () => void
  onControl: (listener: (message: StreamControlMessage) => void) => void
  onClose: (listener: () => void) => void
}

export type StreamImplementation<I extends z.ZodType, E> = (
  input: z.output<I>,
  sink: StreamSink<E>,
  signal: AbortSignal,
) => Promise<void>

/**
 * Validates the input and, if valid, runs the stream in the background, sending events to
 * `port`. Resolves as soon as the stream has started (or was rejected); the stream then ends
 * with an `end` or `error` message, or silently when the renderer cancels or closes the port.
 */
export async function startStream<I extends z.ZodType, E>(
  channel: string,
  schema: I,
  implementation: StreamImplementation<I, E>,
  rawInput: unknown,
  openPort: () => StreamPort,
  logger: Logger = defaultLog,
): Promise<IpcResult<void>> {
  const parsed = schema.safeParse(rawInput)
  if (!parsed.success) {
    const message = describeInvalidInput(parsed.error)
    logger.warn(`IPC stream ${channel}: rejected input:`, message)
    return { ok: false, error: { code: 'invalid-input', message } }
  }

  const port = openPort()
  const controller = new AbortController()
  let finished = false

  const finish = (message?: StreamMessage<E>) => {
    if (finished) return
    finished = true
    if (message) port.postMessage(message)
    port.close()
  }

  port.onControl((message) => {
    if (message.type === 'cancel') {
      controller.abort()
      finish()
    }
  })
  port.onClose(() => {
    controller.abort()
    finished = true
  })

  const sink: StreamSink<E> = {
    next: (data) => {
      if (!finished && !controller.signal.aborted) port.postMessage({ type: 'data', data })
    },
  }

  void implementation(parsed.data, sink, controller.signal).then(
    () => finish(controller.signal.aborted ? undefined : { type: 'end' }),
    (error: unknown) => {
      if (controller.signal.aborted) return finish()
      if (!(error instanceof IpcFailure)) logger.error(`IPC stream ${channel} failed:`, error)
      finish({ type: 'error', error: toIpcError(error) })
    },
  )

  return { ok: true, value: undefined }
}
