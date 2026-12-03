import { describe, expect, it } from 'vitest'
import { findJsonError } from './json-error'

describe('findJsonError', () => {
  it.each([
    '{}',
    '[]',
    '0',
    '"text"',
    'true',
    'false',
    'null',
    '-1.5e+10',
    '{ "a": [1, 2, { "b": null }], "c": "d\\n\\u00e4\\"" }',
    '  \n\t{\n  "version": 1\n}\n  ',
    '{"unicode":"ä ö ü – 日本語"}',
  ])('accepts valid JSON: %j', (text) => {
    expect(findJsonError(text)).toBeUndefined()
    expect(() => JSON.parse(text)).not.toThrow()
  })

  it.each([
    ['a stray comma', '{\n  "a": 1,\n  "b": ,\n}', 3, "unexpected ','"],
    ['a trailing comma in an object', '{\n  "a": 1,\n}', 3, "expected a name in quotes, found '}'"],
    ['a trailing comma in an array', '[\n  1,\n  2,\n]', 4, "unexpected ']'"],
    ['single quotes', "{\n  'a': 1\n}", 2, "expected a name in quotes, found '''"],
    ['a missing colon', '{\n  "a" 1\n}', 2, "expected ':', found '1'"],
    ['a missing comma', '{\n  "a": 1\n  "b": 2\n}', 3, "expected ',' or '}', found '\"'"],
    ['a missing comma in an array', '[1 2]', 1, "expected ',' or ']', found '2'"],
    ['a comment', '{\n  // note\n  "a": 1\n}', 2, "expected a name in quotes, found '/'"],
    ['an unterminated object', '{\n  "a": 1\n', 3, "expected ',' or '}', found end of the file"],
    ['an empty file', '', 1, 'unexpected end of the file'],
    ['only spaces', '  \n \n', 3, 'unexpected end of the file'],
    ['plain YAML', 'version: 1\n', 1, "unexpected 'v'"],
    ['text after the value', '{"a":1} x', 1, "unexpected 'x'"],
    ['a second value', '{"a":1}\n{"b":2}', 2, "unexpected '{'"],
    ['an unterminated string', '{\n  "a": "text\n}', 2, 'unterminated string'],
    ['a bad escape', '{"a": "\\x"}', 1, 'bad escape in a string'],
    ['a bad unicode escape', '{"a": "\\u12"}', 1, 'bad \\u escape in a string'],
    ['a leading zero', '[01]', 1, "unexpected '1'"],
    ['a number that stops short', '[1.]', 1, "unexpected '.'"],
    ['a bare word', '{"a": yes}', 1, "unexpected 'y'"],
    ['a misspelt literal', '[tru]', 1, "unexpected 't'"],
  ])('finds %s', (_name, text, line, message) => {
    expect(findJsonError(text)).toEqual({ line, message })
    expect(() => JSON.parse(text)).toThrow()
  })

  it('agrees with JSON.parse on what is valid, for a set of tricky inputs', () => {
    const inputs = [
      '{"a":}',
      '[,]',
      '[1,,2]',
      '{"a":1,,}',
      '"\\',
      '{"a":"\t"}',
      '-',
      '1e',
      '{"a":1}}',
      '[[[]]]',
      '{"":{}}',
    ]
    for (const text of inputs) {
      let valid = true
      try {
        JSON.parse(text)
      } catch {
        valid = false
      }
      expect(findJsonError(text) === undefined, text).toBe(valid)
    }
  })

  it('does not run out of stack for deeply nested text', () => {
    expect(findJsonError('['.repeat(5000))).toMatchObject({ message: 'nested too deeply' })
    expect(findJsonError('['.repeat(100) + ']'.repeat(100))).toBeUndefined()
  })

  it('is fast for a large file', () => {
    const text = JSON.stringify({
      items: Array.from({ length: 20000 }, (_, i) => ({ id: i, name: `n${i}` })),
    })
    const started = performance.now()
    expect(findJsonError(text)).toBeUndefined()
    expect(performance.now() - started).toBeLessThan(500)
  })
})
