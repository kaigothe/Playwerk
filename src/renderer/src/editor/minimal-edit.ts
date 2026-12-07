/**
 * The smallest edit that turns one text into another when only whole lines differ: the common
 * beginning and the common end (both in whole lines) stay, what lies between is replaced. As
 * offsets, so that it does not depend on the editor.
 */
export interface MinimalEdit {
  /** Offset where the replaced part starts. */
  start: number
  /** Offset where it ends (exclusive). */
  end: number
  text: string
}

export function minimalEdit(before: string, after: string): MinimalEdit | undefined {
  if (before === after) return undefined
  const old = before.split('\n')
  const next = after.split('\n')
  /** Offset of the start of every line. */
  const starts = (lines: string[]) => {
    const result: number[] = []
    let offset = 0
    for (const line of lines) {
      result.push(offset)
      offset += line.length + 1
    }
    return result
  }
  const oldStarts = starts(old)
  const nextStarts = starts(next)
  // Each side keeps at least one line of its own in the middle, so that every cut is at a line start.
  let head = 0
  while (head < old.length - 1 && head < next.length - 1 && old[head] === next[head]) head++
  let tail = 0
  while (
    tail < old.length - 1 - head &&
    tail < next.length - 1 - head &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail++
  const end = (text: string, lineStarts: number[], count: number) =>
    tail === 0 ? text.length : lineStarts[count - tail]!
  return {
    start: oldStarts[head]!,
    end: end(before, oldStarts, old.length),
    text: after.slice(nextStarts[head]!, end(after, nextStarts, next.length)),
  }
}

/** Applies an edit to a text (for tests and for checking). */
export function applyEdit(text: string, edit: MinimalEdit): string {
  return text.slice(0, edit.start) + edit.text + text.slice(edit.end)
}
