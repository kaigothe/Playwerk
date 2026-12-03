import { describe, expect, it } from 'vitest'
import { createEventParser, parseEventLine, type ParsedLine } from './events'

const taskStart = {
  v: 1,
  type: 'task-start',
  taskId: 't1',
  task: 'Ping',
  isHandler: false,
}

describe('parseEventLine', () => {
  it('parses a valid event', () => {
    const parsed = parseEventLine(JSON.stringify(taskStart))
    expect(parsed).toEqual({ kind: 'event', event: taskStart })
  })

  it.each([
    ['plain text', '[WARNING]: Platform linux on host x is using the discovered Python'],
    ['broken JSON', '{"v":1,"type":"task-st'],
    ['unknown event type', '{"v":1,"type":"party-time"}'],
    ['wrong protocol version', JSON.stringify({ ...taskStart, v: 2 })],
    ['missing field', '{"v":1,"type":"task-start","taskId":"t1"}'],
    ['JSON that is not an object', '[1,2,3]'],
  ])('returns %s as a raw line', (_name, line) => {
    expect(parseEventLine(line)).toEqual({ kind: 'raw', line })
  })

  it('rejects a host status Playwerk does not know', () => {
    const line = JSON.stringify({
      v: 1,
      type: 'host-result',
      task: 'x',
      host: 'h',
      status: 'exploded',
      ignored: false,
      result: {},
    })
    expect(parseEventLine(line).kind).toBe('raw')
  })
})

describe('createEventParser', () => {
  function collect() {
    const lines: ParsedLine[] = []
    return { lines, parser: createEventParser((parsed) => lines.push(parsed)) }
  }

  it('reassembles lines split across chunks', () => {
    const { lines, parser } = collect()
    const text = JSON.stringify(taskStart)
    parser.push(text.slice(0, 10))
    expect(lines).toHaveLength(0)
    parser.push(`${text.slice(10)}\n`)
    expect(lines).toEqual([{ kind: 'event', event: taskStart }])
  })

  it('handles several lines in one chunk, CRLF and empty lines', () => {
    const { lines, parser } = collect()
    parser.push(`${JSON.stringify(taskStart)}\r\n\r\nwarning text\n`)
    expect(lines.map((line) => line.kind)).toEqual(['event', 'raw'])
    expect(lines[1]).toEqual({ kind: 'raw', line: 'warning text' })
  })

  it('flushes a last line without newline on end()', () => {
    const { lines, parser } = collect()
    parser.push(JSON.stringify(taskStart))
    expect(lines).toHaveLength(0)
    parser.end()
    expect(lines).toHaveLength(1)
  })
})
