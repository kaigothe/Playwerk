/*
 * Finds where JSON text first goes wrong. JSON.parse says that it did, and newer JavaScript
 * engines also where, but not all do (Electron's did not at the time of writing), and the
 * wording differs from version to version. A user who edited a file by hand needs "line 3",
 * so this reads the text itself, strictly as JSON (RFC 8259: no comments, no trailing commas,
 * no single quotes).
 */

export interface JsonError {
  /** 1-based line of the first problem. */
  line: number
  message: string
}

class Stop extends Error {
  constructor(
    readonly position: number,
    message: string,
  ) {
    super(message)
  }
}

const MAX_DEPTH = 200

function describeChar(text: string, position: number): string {
  if (position >= text.length) return 'end of the file'
  const char = text[position]!
  return char === '\n' ? 'end of the line' : `'${char}'`
}

/** The first syntax error of `text`, or undefined when it is valid JSON. */
export function findJsonError(text: string): JsonError | undefined {
  let i = 0

  const unexpected = (what = 'unexpected'): never => {
    throw new Stop(i, `${what} ${describeChar(text, i)}`)
  }
  const skip = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i]!)) i++
  }
  const literal = (word: string) => {
    if (!text.startsWith(word, i)) unexpected()
    i += word.length
  }

  const string = () => {
    i++ // opening quote
    for (;;) {
      if (i >= text.length) throw new Stop(i, 'unterminated string')
      const char = text[i]!
      if (char === '"') {
        i++
        return
      }
      if (char === '\n') throw new Stop(i, 'unterminated string')
      if (char < ' ') unexpected('control character in a string:')
      if (char === '\\') {
        const next = text[i + 1]
        if (next === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
            throw new Stop(i, 'bad \\u escape in a string')
          }
          i += 6
        } else if (next !== undefined && '"\\/bfnrt'.includes(next)) {
          i += 2
        } else {
          throw new Stop(i, 'bad escape in a string')
        }
      } else {
        i++
      }
    }
  }

  const number = () => {
    const match = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i))
    if (!match) unexpected()
    i += match![0].length
    // "01" or "1.": a number that stops short of what follows it.
    if (/[\d.eE+-]/.test(text[i] ?? '')) unexpected()
  }

  const value = (depth: number): void => {
    if (depth > MAX_DEPTH) throw new Stop(i, 'nested too deeply')
    skip()
    const char = text[i]
    if (char === '{') {
      i++
      skip()
      if (text[i] === '}') {
        i++
        return
      }
      for (;;) {
        skip()
        if (text[i] !== '"') unexpected('expected a name in quotes, found')
        string()
        skip()
        if (text[i] !== ':') unexpected("expected ':', found")
        i++
        value(depth + 1)
        skip()
        if (text[i] === ',') {
          i++
          continue
        }
        if (text[i] === '}') {
          i++
          return
        }
        unexpected("expected ',' or '}', found")
      }
    } else if (char === '[') {
      i++
      skip()
      if (text[i] === ']') {
        i++
        return
      }
      for (;;) {
        value(depth + 1)
        skip()
        if (text[i] === ',') {
          i++
          continue
        }
        if (text[i] === ']') {
          i++
          return
        }
        unexpected("expected ',' or ']', found")
      }
    } else if (char === '"') {
      string()
    } else if (char === 't') {
      literal('true')
    } else if (char === 'f') {
      literal('false')
    } else if (char === 'n') {
      literal('null')
    } else if (char === '-' || (char !== undefined && char >= '0' && char <= '9')) {
      number()
    } else {
      unexpected()
    }
  }

  try {
    value(0)
    skip()
    if (i < text.length) unexpected('unexpected')
    return undefined
  } catch (error) {
    if (!(error instanceof Stop)) throw error
    const position = Math.min(error.position, text.length)
    return { line: text.slice(0, position).split('\n').length, message: error.message }
  }
}
