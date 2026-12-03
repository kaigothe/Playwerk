/*
 * Documentation comments: lines that start with `#|` directly above a YAML key are the key's
 * documentation, written in Markdown. Ansible takes them for comments and ignores them.
 *
 *   #| The port the web server listens on.
 *   #| Use `8080` behind the proxy.
 *   web_port: 80
 *
 * Rules:
 *  - Consecutive `#|` lines form one block; any other line (also an empty one, or a plain `#`
 *    comment) ends it.
 *  - A block belongs to the YAML key on the line right after it. If that line is no key (a list
 *    item without a key, text, empty), the block belongs to nothing and is left out.
 *  - The text of a line is what follows `#|`, without one space after it. Indentation in front of
 *    the `#|` is free.
 */

export interface DocBlock {
  /** The key the block documents. */
  key: string
  /** 1-based line of the key. */
  keyLine: number
  /** 1-based first and last line of the `#|` lines. */
  startLine: number
  endLine: number
  /** The Markdown text, one entry per line. */
  lines: string[]
  /** The Markdown text as one string. */
  markdown: string
}

const DOC_LINE = /^\s*#\|(?: ?)(.*)$/
const KEY_LINE = /^\s*(?:-\s+)?(?:(["'])([^"'\n]+)\1|([A-Za-z_][\w.-]*))\s*:(?:\s|$)/

/** Every documentation block of a YAML text, in the order of the text. */
export function parseDocComments(text: string): DocBlock[] {
  const lines = text.split(/\r?\n/)
  const blocks: DocBlock[] = []
  for (let index = 0; index < lines.length; index++) {
    if (!DOC_LINE.test(lines[index]!)) continue
    const start = index
    const content: string[] = []
    while (index < lines.length && DOC_LINE.test(lines[index]!)) {
      content.push(DOC_LINE.exec(lines[index]!)![1]!.trimEnd())
      index++
    }
    const end = index - 1
    const keyMatch = index < lines.length ? KEY_LINE.exec(lines[index]!) : null
    // `index` is now the line after the block: either the key, or nothing it could document.
    if (keyMatch) {
      blocks.push({
        key: keyMatch[2] ?? keyMatch[3]!,
        keyLine: index + 1,
        startLine: start + 1,
        endLine: end + 1,
        lines: content,
        markdown: content.join('\n').trim(),
      })
    }
    // The line after the block may itself start another block; look at it again.
    index--
  }
  return blocks.filter((block) => block.markdown !== '')
}

/** The lines (1-based) that hold documentation, for dimming them in the editor. */
export function docCommentLines(text: string): number[] {
  const found: number[] = []
  text.split(/\r?\n/).forEach((line, index) => {
    if (DOC_LINE.test(line)) found.push(index + 1)
  })
  return found
}
