import { ipcMain, MessageChannelMain, type IpcMainInvokeEvent } from 'electron'
import type { z } from 'zod'
import {
  contractEntries,
  STREAM_PORT_CHANNEL,
  type IpcImplementation,
  type IpcResult,
  type StreamControlMessage,
  type StreamOpenRequest,
} from '@shared/ipc/contract'
import { log } from '../log'
import { createProcedureHandler } from './procedure'
import { startStream, type StreamImplementation } from './stream'

const forbidden: IpcResult<never> = {
  ok: false,
  error: { code: 'forbidden', message: 'Caller is not the Playwerk window.' },
}

function isStreamOpenRequest(value: unknown): value is StreamOpenRequest {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as StreamOpenRequest).streamId === 'string' &&
    (value as StreamOpenRequest).streamId.length <= 64
  )
}

/**
 * Registers a handler for every entry of the IPC contract. Calls from frames other than the
 * app's own page (`isTrustedSender`) are refused before any input is looked at.
 */
export function registerIpc(
  implementation: IpcImplementation,
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean,
): void {
  for (const { area, name, channel, entry } of contractEntries()) {
    const impl = (implementation as Record<string, Record<string, unknown>>)[area]?.[name]
    if (typeof impl !== 'function') throw new Error(`No IPC implementation for ${channel}`)

    if (entry.kind === 'procedure') {
      const handler = createProcedureHandler(
        channel,
        entry.input,
        impl as (input: unknown) => unknown,
      )
      ipcMain.handle(channel, (event, rawInput: unknown) =>
        isTrustedSender(event) ? handler(rawInput) : forbidden,
      )
      continue
    }

    ipcMain.handle(channel, (event, request: unknown) => {
      if (!isTrustedSender(event)) return forbidden
      if (!isStreamOpenRequest(request)) {
        return { ok: false, error: { code: 'invalid-input', message: 'Malformed stream request.' } }
      }

      return startStream(
        channel,
        entry.input,
        impl as StreamImplementation<z.ZodType, unknown>,
        request.input,
        () => {
          const { port1, port2 } = new MessageChannelMain()
          event.sender.postMessage(STREAM_PORT_CHANNEL, { streamId: request.streamId }, [port1])
          port2.start()
          return {
            postMessage: (message) => port2.postMessage(message),
            close: () => port2.close(),
            onControl: (listener) =>
              port2.on('message', (message) => listener(message.data as StreamControlMessage)),
            onClose: (listener) => port2.on('close', listener),
          }
        },
      )
    })
  }

  log.info(`IPC: registered ${contractEntries().length} channels`)
}
