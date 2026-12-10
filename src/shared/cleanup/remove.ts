import { isMap, isScalar, LineCounter, parseDocument } from 'yaml'

/** One line of the preview: its number in the file, its text, and whether the action takes it away. */
export interface PreviewLine {
  no: number
  text: string
  removed: boolean
}

export type Removal =
  | { ok: true; text: string; preview: PreviewLine[] }
  | { ok: false; reason: 'not-found' | 'not-top-level' | 'invalid-yaml' | 'encrypted' }

const CONTEXT = 2

/**
 * Takes a variable out of a variables file (the top-level key of a `group_vars`, `host_vars` or
 * `defaults` file): the key's lines, all of them when the value runs over several. Everything
 * else stays as it is, byte for byte, with its comments. The place is checked again: the key
 * must stand at that line, or nothing is changed. Returns the new text and a preview with two lines
 * of context.
 */
export function removeVariable(text: string, name: string, line: number): Removal {
  if (text.trimStart().startsWith('$ANSIBLE_VAULT;')) return { ok: false, reason: 'encrypted' }
  const counter = new LineCounter()
  const document = parseDocument(text, { lineCounter: counter })
  if (document.errors.length > 0) return { ok: false, reason: 'invalid-yaml' }
  const root = document.contents
  if (!isMap(root) || root.flow) return { ok: false, reason: 'not-top-level' }
  const pair = root.items.find(
    (candidate) =>
      isScalar(candidate.key) &&
      candidate.key.value === name &&
      counter.linePos(candidate.key.range![0]).line === line,
  )
  if (!pair) {
    // A key of that name elsewhere is not the place the report meant.
    const elsewhere = root.items.some(
      (candidate) => isScalar(candidate.key) && candidate.key.value === name,
    )
    return { ok: false, reason: elsewhere ? 'not-found' : 'not-top-level' }
  }
  const key = pair.key as { range: [number, number, number] }
  const value = pair.value as { range?: [number, number, number] } | null
  const first = counter.linePos(key.range[0]).line
  const lines = text.split('\n')
  const endOffset = value?.range ? Math.max(key.range[1], value.range[1] - 1) : key.range[1] - 1
  let last = counter.linePos(Math.max(key.range[0], endOffset)).line
  // The range of a block value reaches over the empty lines behind it: they stay.
  while (last > first && lines[last - 1]!.trim() === '') last--
  const removedText = [...lines.slice(0, first - 1), ...lines.slice(last)].join('\n')
  if (parseDocument(removedText).errors.length > 0) return { ok: false, reason: 'invalid-yaml' }
  const from = Math.max(1, first - CONTEXT)
  const to = Math.min(lines.length, last + CONTEXT)
  const preview: PreviewLine[] = []
  for (let no = from; no <= to; no++) {
    preview.push({
      no,
      text: lines[no - 1]!.replace(/\r$/, ''),
      removed: no >= first && no <= last,
    })
  }
  return { ok: true, text: removedText, preview }
}
