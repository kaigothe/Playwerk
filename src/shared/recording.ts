/*
 * Terminal recordings (M3-03): asciicast v2 files in the app data, listed per server.
 * Only what the server sends is recorded, never what is typed: a password typed at a prompt
 * is not echoed by the server, so it is not in the recording. The output can still show secrets
 * (a `cat` of a file), which is why the window says so.
 */

export interface RecordingInfo {
  id: number
  host: string
  /** Epoch milliseconds. */
  started: number
  /** Seconds; undefined while the session is still being recorded or was cut off. */
  duration?: number
  bytes: number
}

export type RecordingReadResult =
  | { status: 'ok'; text: string; host: string }
  | { status: 'gone' }
  | { status: 'too-large'; bytes: number }

export type RecordingExportResult =
  { status: 'saved'; path: string } | { status: 'cancelled' | 'gone' }

/** The default time recordings are kept. */
export const DEFAULT_RETENTION_DAYS = 90
export const MAX_RETENTION_DAYS = 3650

export interface Cast {
  width: number
  height: number
  events: { at: number; kind: 'o' | 'r'; data: string }[]
}

/** Reads an asciicast v2 file; undefined when the header is not v2. */
export function parseCast(text: string): Cast | undefined {
  const lines = text.split('\n').filter((line) => line.length > 0)
  if (lines.length === 0) return undefined
  let header: unknown
  try {
    header = JSON.parse(lines[0]!)
  } catch {
    return undefined
  }
  if (typeof header !== 'object' || header === null) return undefined
  const h = header as Record<string, unknown>
  if (h['version'] !== 2 || typeof h['width'] !== 'number' || typeof h['height'] !== 'number')
    return undefined
  const events: Cast['events'] = []
  for (const line of lines.slice(1)) {
    try {
      const event = JSON.parse(line) as unknown
      if (!Array.isArray(event) || typeof event[0] !== 'number' || typeof event[2] !== 'string')
        continue
      if (event[1] === 'o' || event[1] === 'r')
        events.push({ at: event[0], kind: event[1], data: event[2] })
    } catch {
      // A line cut off by a crash ends the recording.
      break
    }
  }
  return { width: h['width'], height: h['height'], events }
}
