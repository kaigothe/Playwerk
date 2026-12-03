import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  contractEntries,
  STREAM_PORT_CHANNEL,
  type IpcClient,
  type PlatformApi,
  type IpcResult,
  type StreamControlMessage,
  type StreamHandlers,
  type StreamMessage,
} from '@shared/ipc/contract'

/*
 * Builds `window.playwerk` from the IPC contract. The renderer gets one function per contract
 * entry and nothing else: no ipcRenderer, no generic invoke, no Node.js.
 */

interface PendingStream {
  handlers: StreamHandlers<unknown>
  port?: MessagePort
  cancelled: boolean
}

const streams = new Map<string, PendingStream>()

function closeStream(streamId: string): void {
  const stream = streams.get(streamId)
  stream?.port?.close()
  streams.delete(streamId)
}

function attachPort(streamId: string, port: MessagePort): void {
  const stream = streams.get(streamId)
  if (!stream || stream.cancelled) {
    // Cancelled before the port arrived: tell the main process to stop, then forget it.
    port.postMessage({ type: 'cancel' } satisfies StreamControlMessage)
    port.close()
    streams.delete(streamId)
    return
  }

  stream.port = port
  port.onmessage = (event: MessageEvent<StreamMessage<unknown>>) => {
    const message = event.data
    if (message.type === 'data') {
      stream.handlers.onData(message.data)
    } else if (message.type === 'end') {
      closeStream(streamId)
      stream.handlers.onEnd?.()
    } else {
      closeStream(streamId)
      stream.handlers.onError?.(message.error)
    }
  }
  port.start()
}

ipcRenderer.on(STREAM_PORT_CHANNEL, (event, payload: { streamId: string }) => {
  const port = event.ports[0]
  if (port) attachPort(payload.streamId, port)
})

function openStream(
  channel: string,
  input: unknown,
  handlers: StreamHandlers<unknown>,
): () => void {
  const streamId = crypto.randomUUID()
  streams.set(streamId, { handlers, cancelled: false })

  void (ipcRenderer.invoke(channel, { streamId, input }) as Promise<IpcResult<void>>).then(
    (result) => {
      if (!result.ok) {
        closeStream(streamId)
        handlers.onError?.(result.error)
      }
    },
  )

  return () => {
    const stream = streams.get(streamId)
    if (!stream) return
    stream.cancelled = true
    stream.port?.postMessage({ type: 'cancel' } satisfies StreamControlMessage)
    if (stream.port) closeStream(streamId)
  }
}

function buildClient(): IpcClient {
  const client: Record<string, Record<string, unknown>> = {}
  for (const { area, name, channel, entry } of contractEntries()) {
    client[area] ??= {}
    client[area][name] =
      entry.kind === 'procedure'
        ? (input?: unknown) => ipcRenderer.invoke(channel, input)
        : (input: unknown, handlers: StreamHandlers<unknown>) =>
            openStream(channel, input, handlers)
  }
  // Not an IPC call: the path of a dropped file or folder is known to the preload only.
  client['files'] = { pathForFile: (file: File) => webUtils.getPathForFile(file) }
  return client as unknown as IpcClient & PlatformApi
}

contextBridge.exposeInMainWorld('playwerk', buildClient())
