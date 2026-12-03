import { describe, expect, it } from 'vitest'
import { createMessageReader, encodeMessage } from './jsonrpc'

function read(chunks: Buffer[]) {
  const messages: unknown[] = []
  const problems: string[] = []
  const reader = createMessageReader(
    (m) => messages.push(m),
    (p) => problems.push(p),
  )
  for (const chunk of chunks) reader.push(chunk)
  return { messages, problems }
}

describe('encodeMessage', () => {
  it('puts the length of the body in bytes in front', () => {
    const encoded = encodeMessage({ a: 1 }).toString('utf8')
    expect(encoded).toBe('Content-Length: 7\r\n\r\n{"a":1}')
  })

  it('counts bytes, not characters', () => {
    const text = 'Größe – 日本語'
    const encoded = encodeMessage({ text })
    const bodyBytes = Buffer.byteLength(JSON.stringify({ text }))
    expect(bodyBytes).toBeGreaterThan(JSON.stringify({ text }).length)
    expect(encoded.toString('ascii', 0, 30)).toContain(`Content-Length: ${bodyBytes}`)
  })
})

describe('createMessageReader', () => {
  it('reads a message', () => {
    expect(read([encodeMessage({ id: 1 })]).messages).toEqual([{ id: 1 }])
  })

  it('reads several messages in one chunk, in order', () => {
    const chunk = Buffer.concat([
      encodeMessage({ n: 1 }),
      encodeMessage({ n: 2 }),
      encodeMessage({ n: 3 }),
    ])
    expect(read([chunk]).messages).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }])
  })

  it('reads a message that arrives in pieces, down to single bytes', () => {
    const encoded = encodeMessage({ text: 'Größe – 日本語', list: [1, 2, 3] })
    const bytes = [...encoded].map((byte) => Buffer.from([byte]))
    expect(read(bytes).messages).toEqual([{ text: 'Größe – 日本語', list: [1, 2, 3] }])
  })

  it('waits for the rest of a body, and for the rest of the headers', () => {
    const encoded = encodeMessage({ id: 7 })
    const reader = (() => {
      const messages: unknown[] = []
      return { messages, push: createMessageReader((m) => messages.push(m)).push }
    })()
    reader.push(encoded.subarray(0, 10))
    reader.push(encoded.subarray(10, encoded.length - 2))
    expect(reader.messages).toEqual([])
    reader.push(encoded.subarray(encoded.length - 2))
    expect(reader.messages).toEqual([{ id: 7 }])
  })

  it('ignores other headers, such as Content-Type, and is not fussy about case', () => {
    const body = Buffer.from('{"ok":true}')
    const chunk = Buffer.concat([
      Buffer.from(
        `content-type: application/vscode-jsonrpc; charset=utf-8\r\nCONTENT-LENGTH: ${body.length}\r\n\r\n`,
      ),
      body,
    ])
    expect(read([chunk]).messages).toEqual([{ ok: true }])
  })

  it('reports a header block without a length, and goes on with the next message', () => {
    const { messages, problems } = read([
      Buffer.from('Foo: bar\r\n\r\n'),
      encodeMessage({ after: true }),
    ])
    expect(problems).toHaveLength(1)
    expect(messages).toEqual([{ after: true }])
  })

  it('reports a body that is not JSON, and goes on', () => {
    const bad = Buffer.concat([Buffer.from('Content-Length: 5\r\n\r\n'), Buffer.from('{oops')])
    const { messages, problems } = read([bad, encodeMessage({ fine: 1 })])
    expect(problems).toEqual(['message body is not valid JSON'])
    expect(messages).toEqual([{ fine: 1 }])
  })

  it('refuses an absurd length instead of waiting for gigabytes', () => {
    const { messages, problems } = read([Buffer.from('Content-Length: 999999999999\r\n\r\n')])
    expect(messages).toEqual([])
    expect(problems[0]).toMatch(/too large/)
  })
})
