/*
 * The framing of the Language Server Protocol: each JSON message is preceded by headers,
 * `Content-Length: <bytes>\r\n\r\n`. The length counts bytes, not characters, so text with
 * umlauts or other scripts must be measured as UTF-8.
 */

export function encodeMessage(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8')
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body])
}

/** Largest message accepted. A document of a few MB plus its list of completions fits easily. */
const MAX_MESSAGE_BYTES = 64 * 1024 * 1024

export interface MessageReader {
  /** Feeds bytes as they arrive, however they are split. */
  push: (chunk: Buffer) => void
}

/**
 * Turns a stream of bytes into messages. `onMessage` gets each parsed message in order;
 * `onProblem` is told about a message that cannot be read (no length, not JSON), after which
 * reading goes on with what follows when it can.
 */
export function createMessageReader(
  onMessage: (message: unknown) => void,
  onProblem: (reason: string) => void = () => undefined,
): MessageReader {
  let buffer: Buffer = Buffer.alloc(0)

  return {
    push(chunk) {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk])

      for (;;) {
        const headerEnd = buffer.indexOf('\r\n\r\n')
        if (headerEnd === -1) return

        const headers = buffer.subarray(0, headerEnd).toString('ascii')
        const match = /^content-length:\s*(\d+)\s*$/im.exec(headers)
        if (!match) {
          // Drop the unreadable header block and look for the next one.
          onProblem(`message without Content-Length: ${JSON.stringify(headers.slice(0, 80))}`)
          buffer = buffer.subarray(headerEnd + 4)
          continue
        }

        const length = Number(match[1])
        if (length > MAX_MESSAGE_BYTES) {
          onProblem(`message of ${length} bytes is too large`)
          buffer = Buffer.alloc(0)
          return
        }

        const bodyStart = headerEnd + 4
        if (buffer.length < bodyStart + length) return // the rest has not arrived yet

        const body = buffer.subarray(bodyStart, bodyStart + length)
        buffer = buffer.subarray(bodyStart + length)
        let parsed: unknown
        try {
          parsed = JSON.parse(body.toString('utf8'))
        } catch {
          onProblem('message body is not valid JSON')
          continue
        }
        onMessage(parsed)
      }
    },
  }
}
