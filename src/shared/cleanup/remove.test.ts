import { describe, expect, it } from 'vitest'
import { removeVariable } from './remove'

const FILE = [
  '# the ports',
  'http_port: 80   # plain',
  'https_port: 443',
  'motd: |',
  '  line one',
  '  line two',
  'last: 1',
  '',
].join('\n')

describe('removeVariable', () => {
  it('takes out one key and leaves everything else as it was, comments included', () => {
    const result = removeVariable(FILE, 'http_port', 2)
    expect(result.ok && result.text).toBe(
      ['# the ports', 'https_port: 443', 'motd: |', '  line one', '  line two', 'last: 1', ''].join(
        '\n',
      ),
    )
  })

  it('takes all lines of a value that runs over several', () => {
    const result = removeVariable(FILE, 'motd', 4)
    expect(result.ok && result.text).toBe(
      ['# the ports', 'http_port: 80   # plain', 'https_port: 443', 'last: 1', ''].join('\n'),
    )
    expect(
      result.ok && result.preview.filter((line) => line.removed).map((line) => line.no),
    ).toEqual([4, 5, 6])
  })

  it('previews the removed lines with two lines of context on each side', () => {
    const result = removeVariable(FILE, 'https_port', 3)
    expect(result.ok && result.preview).toEqual([
      { no: 1, text: '# the ports', removed: false },
      { no: 2, text: 'http_port: 80   # plain', removed: false },
      { no: 3, text: 'https_port: 443', removed: true },
      { no: 4, text: 'motd: |', removed: false },
      { no: 5, text: '  line one', removed: false },
    ])
  })

  it('changes nothing when the key is not at that line any more, or is not a top-level key', () => {
    expect(removeVariable(FILE, 'http_port', 3)).toEqual({ ok: false, reason: 'not-found' })
    expect(removeVariable(FILE, 'missing', 1)).toEqual({ ok: false, reason: 'not-top-level' })
    expect(removeVariable('- a\n- b\n', 'a', 1)).toEqual({ ok: false, reason: 'not-top-level' })
    expect(removeVariable('a: [1\n', 'a', 1)).toEqual({ ok: false, reason: 'invalid-yaml' })
    expect(removeVariable('$ANSIBLE_VAULT;1.1;AES256\n6162\n', 'a', 1)).toEqual({
      ok: false,
      reason: 'encrypted',
    })
  })

  it('removes the last key of a file and keeps CRLF', () => {
    const result = removeVariable('a: 1\r\nb: 2\r\n', 'b', 2)
    expect(result.ok && result.text).toBe('a: 1\r\n')
    const only = removeVariable('a: 1\n', 'a', 1)
    expect(only.ok && only.text.trim()).toBe('')
  })
})
