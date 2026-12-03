import { z } from 'zod'

/*
 * Events of the Ansible bridge. The callback plugin (resources/ansible/callback_plugins/
 * playwerk.py) writes one JSON object per line (NDJSON) to stdout; this file is the TypeScript
 * side of that format. Change both together and raise PROTOCOL_VERSION for breaking changes.
 */

export const PROTOCOL_VERSION = 1

export const hostStatuses = ['ok', 'changed', 'failed', 'skipped', 'unreachable'] as const
export type HostStatus = (typeof hostStatuses)[number]

const base = { v: z.literal(PROTOCOL_VERSION) }

const diffEntry = z.object({
  before: z.string().optional(),
  after: z.string().optional(),
  beforeHeader: z.string().optional(),
  afterHeader: z.string().optional(),
  /** Pre-rendered unified diff, when the module provides one. */
  prepared: z.string().optional(),
})

const hostStats = z.object({
  ok: z.number(),
  changed: z.number(),
  failures: z.number(),
  unreachable: z.number(),
  skipped: z.number(),
  rescued: z.number(),
  ignored: z.number(),
})

export const ansibleEventSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('playbook-start'), playbook: z.string().optional() }),
  z.object({
    ...base,
    type: z.literal('play-start'),
    play: z.string(),
    hosts: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('task-start'),
    /** Identifies the task; all `host-result` events of the task carry the same id. */
    taskId: z.string(),
    task: z.string(),
    action: z.string().optional(),
    /** `file:line` of the task in the project. */
    path: z.string().optional(),
    role: z.string().optional(),
    isHandler: z.boolean(),
  }),
  z.object({
    ...base,
    type: z.literal('host-result'),
    taskId: z.string().optional(),
    task: z.string(),
    host: z.string(),
    status: z.enum(hostStatuses),
    /** The task failed but `ignore_errors` let the run continue. */
    ignored: z.boolean(),
    msg: z.string().optional(),
    /** Loop item label, when the result belongs to one iteration of a loop. */
    item: z.string().optional(),
    /** The module result as JSON (already censored by Ansible for `no_log` tasks). */
    result: z.record(z.string(), z.unknown()),
  }),
  z.object({
    ...base,
    type: z.literal('diff'),
    taskId: z.string().optional(),
    task: z.string(),
    host: z.string(),
    diffs: z.array(diffEntry),
  }),
  z.object({
    ...base,
    type: z.literal('stats'),
    hosts: z.record(z.string(), hostStats),
  }),
])

export type AnsibleEvent = z.infer<typeof ansibleEventSchema>
export type AnsibleEventType = AnsibleEvent['type']

/** What came out of one line of stdout. */
export type ParsedLine =
  | { kind: 'event'; event: AnsibleEvent }
  /** Not an event: a warning, a traceback or output from something other than the plugin. */
  | { kind: 'raw'; line: string }

/** Parses one line. Never throws: a line that is not a valid event is returned as `raw`. */
export function parseEventLine(line: string): ParsedLine {
  if (line.startsWith('{')) {
    try {
      const parsed = ansibleEventSchema.safeParse(JSON.parse(line))
      if (parsed.success) return { kind: 'event', event: parsed.data }
    } catch {
      // Not JSON: falls through to raw.
    }
  }
  return { kind: 'raw', line }
}

/**
 * Turns arbitrarily split chunks of stdout into lines and parses them. Call `end()` once the
 * stream is over to flush a last line without a newline.
 */
export function createEventParser(onLine: (parsed: ParsedLine) => void) {
  let pending = ''

  const emit = (line: string) => {
    const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line
    if (trimmed !== '') onLine(parseEventLine(trimmed))
  }

  return {
    push(chunk: string): void {
      pending += chunk
      let newline = pending.indexOf('\n')
      while (newline !== -1) {
        emit(pending.slice(0, newline))
        pending = pending.slice(newline + 1)
        newline = pending.indexOf('\n')
      }
    },
    end(): void {
      if (pending !== '') emit(pending)
      pending = ''
    },
  }
}
