/*
 * Styling of the Markdown in `#|` documentation lines while they are shown as text (the cursor
 * is in the block), in the way Xcode shows Markdown in a comment: the text stays as typed, the
 * signs (`#`, `*`, `-`, `>`, backticks) get an accent colour, headings and `**bold**` are bold,
 * `*italic*` is italic, `code` is set apart. Only what is needed to tell these apart: no full
 * Markdown parser, and a line is looked at alone (except for the lines of a code fence).
 */

export type DocStyleClass =
  | 'pw-md-marker'
  | 'pw-md-h1'
  | 'pw-md-h2'
  | 'pw-md-h3'
  /** The size of a heading, for the whole text of its line (the sign too). */
  | 'pw-md-s1'
  | 'pw-md-s2'
  | 'pw-md-s3'
  | 'pw-md-bold'
  | 'pw-md-italic'
  | 'pw-md-code'
  | 'pw-md-link'

export interface DocStyleRange {
  /** 1-based line. */
  line: number
  /** 1-based columns; `endColumn` is the first column after the range. */
  startColumn: number
  endColumn: number
  className: DocStyleClass
}

const DOC_PREFIX = /^(\s*#\|) ?/

/** The ranges inside one piece of text (the Markdown of a line), as offsets into that text. */
function inlineRanges(text: string): Array<[number, number, DocStyleClass]> {
  const found: Array<[number, number, DocStyleClass]> = []
  const taken: boolean[] = new Array<boolean>(text.length).fill(false)
  const claim = (start: number, end: number) => {
    for (let i = start; i < end; i++) taken[i] = true
  }
  const free = (start: number, end: number) => {
    for (let i = start; i < end; i++) if (taken[i]) return false
    return true
  }

  // Code first: what is inside backticks is not looked at again.
  for (const match of text.matchAll(/(`+)(.+?)\1/g)) {
    const start = match.index
    const tick = match[1]!.length
    const end = start + match[0].length
    found.push([start, start + tick, 'pw-md-marker'])
    found.push([start + tick, end - tick, 'pw-md-code'])
    found.push([end - tick, end, 'pw-md-marker'])
    claim(start, end)
  }
  // **bold** and __bold__.
  for (const match of text.matchAll(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g)) {
    const start = match.index
    const end = start + match[0].length
    if (!free(start, end)) continue
    found.push([start, start + 2, 'pw-md-marker'])
    found.push([start + 2, end - 2, 'pw-md-bold'])
    found.push([end - 2, end, 'pw-md-marker'])
    claim(start, end)
  }
  // *italic* and _italic_ (an underscore inside a word, as in snake_case, is not one).
  for (const match of text.matchAll(/(?<![\w*])([*_])(?=[^\s*_])(.+?)(?<=[^\s*_])\1(?![\w*])/g)) {
    const start = match.index
    const end = start + match[0].length
    if (!free(start, end)) continue
    found.push([start, start + 1, 'pw-md-marker'])
    found.push([start + 1, end - 1, 'pw-md-italic'])
    found.push([end - 1, end, 'pw-md-marker'])
    claim(start, end)
  }
  // [text](url)
  for (const match of text.matchAll(/\[([^\]\n]+)\]\(([^)\s]+)\)/g)) {
    const start = match.index
    const end = start + match[0].length
    if (!free(start, end)) continue
    const textEnd = start + 1 + match[1]!.length
    found.push([start, start + 1, 'pw-md-marker'])
    found.push([start + 1, textEnd, 'pw-md-link'])
    found.push([textEnd, end, 'pw-md-marker'])
    claim(start, end)
  }
  return found
}

/** The ranges to style in a text, for every `#|` line of it. */
export function styleDocLines(text: string): DocStyleRange[] {
  const ranges: DocStyleRange[] = []
  let previous = 0
  let fenced = false
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1
    const prefix = DOC_PREFIX.exec(raw)
    if (!prefix) return
    // A new block starts outside of any code fence.
    if (previous !== line - 1) fenced = false
    previous = line
    const offset = prefix[0].length
    const content = raw.slice(offset)
    const add = (start: number, end: number, className: DocStyleClass) => {
      if (end > start)
        ranges.push({
          line,
          startColumn: offset + start + 1,
          endColumn: offset + end + 1,
          className,
        })
    }

    if (/^\s*(```|~~~)/.test(content)) {
      add(0, content.length, 'pw-md-marker')
      fenced = !fenced
      return
    }
    if (fenced) {
      add(0, content.length, 'pw-md-code')
      return
    }

    let from = 0
    const heading = /^(#{1,6})(\s+)(?=\S)/.exec(content)
    const quote = /^(\s*>+)(\s?)/.exec(content)
    const list = /^(\s*)([*+-]|\d+[.)])(\s+)(?=\S)/.exec(content)
    if (heading) {
      const level = Math.min(heading[1]!.length, 3) as 1 | 2 | 3
      add(0, content.length, `pw-md-s${level}`)
      add(0, heading[1]!.length, 'pw-md-marker')
      add(heading[0].length, content.length, `pw-md-h${level}`)
      from = heading[0].length
      // The inline signs of a heading are styled too, but it stays bold.
    } else if (quote) {
      add(0, quote[1]!.length, 'pw-md-marker')
      from = quote[0].length
    } else if (list) {
      const start = list[1]!.length
      add(start, start + list[2]!.length, 'pw-md-marker')
      from = list[0].length
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(content)) {
      add(0, content.length, 'pw-md-marker')
      return
    }
    for (const [start, end, className] of inlineRanges(content.slice(from)))
      add(from + start, from + end, className)
  })
  return ranges
}
