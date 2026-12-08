import type { DiffHunk, DiffLine, FileDiff, VaultDiffResult } from '@shared/git'
import type { DecryptValueResult } from '@shared/vault'
import { parseVaultHeader } from '../vault/header'

export const MASK = '••••••••'
const CONTEXT = 3
/** Cells of the comparison table; a bigger pair of files is not compared (the editor shows it). */
const MAX_CELLS = 4_000_000

/** One unit of the comparison: a line, or a whole inline `!vault` block (several lines). */
interface Entry {
  /** What is compared: the real text, decrypted where possible. Never leaves this module. */
  key: string
  /** What is shown. */
  shown: string
  /** 1-based line where the entry starts in its file. */
  line: number
}

export interface VaultDiffDeps {
  decrypt: (ciphertext: string) => Promise<DecryptValueResult>
}

/** A line of decrypted YAML with its values hidden: keys, structure and indentation stay. */
export function maskLine(line: string): string {
  if (/^\s*(---|\.\.\.)?\s*$/.test(line)) return line
  const keyOnly = /^(\s*(?:-\s+)*[^\s#:-][^:]*:)\s*$/.exec(line)
  if (keyOnly) return keyOnly[1]!
  const pair = /^(\s*(?:-\s+)*[^\s#:-][^:]*:\s+)(.+)$/.exec(line)
  if (pair) return /^[|>][-+0-9]*$/.test(pair[2]!.trim()) ? line : `${pair[1]}${MASK}`
  const item = /^(\s*-\s+)(.+)$/.exec(line)
  if (item) return `${item[1]}${MASK}`
  return `${/^\s*/.exec(line)![0]}${MASK}`
}

const oneLine = (text: string) => text.replace(/\r?\n$/, '').replace(/\r?\n/g, ' ⏎ ')

/** Entries of a text whose inline `!vault |` blocks are decrypted (or kept as blobs when locked). */
async function inlineEntries(
  text: string,
  deps: VaultDiffDeps,
  reveal: boolean,
  locked: Set<string>,
): Promise<Entry[]> {
  const lines = text.split(/\r?\n/)
  const entries: Entry[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const start = /^(\s*)(.*?)!vault\s*[|>][-+]?\s*$/.exec(line)
    if (!start) {
      entries.push({ key: line, shown: line, line: i + 1 })
      continue
    }
    const indent = start[1]!.length
    const block: string[] = []
    let j = i + 1
    while (
      j < lines.length &&
      (lines[j]!.trim() === '' || /^\s*/.exec(lines[j]!)![0].length > indent)
    ) {
      block.push(lines[j]!)
      j++
    }
    const cipher = block.join('\n')
    const answer = await deps.decrypt(cipher)
    const prefix = `${start[1]}${start[2]}`
    if (answer.status === 'ok') {
      entries.push({
        key: `${prefix}${answer.text}`,
        shown: `${prefix}${reveal ? oneLine(answer.text) : MASK}`,
        line: i + 1,
      })
    } else {
      if ('id' in answer) locked.add(answer.id)
      entries.push({
        key: `${line}\n${cipher}`,
        shown: `${prefix}!vault ${MASK} (encrypted)`,
        line: i + 1,
      })
    }
    i = j - 1
  }
  return entries
}

type Op = { type: 'eq' | 'del' | 'add'; oi?: number; ni?: number }

/** The lines of the old and the new text that match, by the longest common subsequence. */
function compare(oldKeys: string[], newKeys: string[]): Op[] | undefined {
  let head = 0
  while (head < oldKeys.length && head < newKeys.length && oldKeys[head] === newKeys[head]) head++
  let tailOld = oldKeys.length
  let tailNew = newKeys.length
  while (tailOld > head && tailNew > head && oldKeys[tailOld - 1] === newKeys[tailNew - 1]) {
    tailOld--
    tailNew--
  }
  const n = tailOld - head
  const m = tailNew - head
  if (n * m > MAX_CELLS) return undefined
  // lcs[i][j]: length of the common part of old[head+i..] and new[head+j..].
  const width = m + 1
  const lcs = new Uint32Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] =
        oldKeys[head + i] === newKeys[head + j]
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!)
    }
  }
  const ops: Op[] = []
  for (let i = 0; i < head; i++) ops.push({ type: 'eq', oi: i, ni: i })
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && oldKeys[head + i] === newKeys[head + j]) {
      ops.push({ type: 'eq', oi: head + i, ni: head + j })
      i++
      j++
    } else if (i < n && (j === m || lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!)) {
      // Deleted lines come before the added ones, as in `git diff`.
      ops.push({ type: 'del', oi: head + i })
      i++
    } else {
      ops.push({ type: 'add', ni: head + j })
      j++
    }
  }
  for (let k = 0; k < oldKeys.length - tailOld; k++) {
    ops.push({ type: 'eq', oi: tailOld + k, ni: tailNew + k })
  }
  return ops
}

/** Hunks with three lines of context, like `git diff -U3`, from the shown text of the entries. */
function toDiff(oldEntries: Entry[], newEntries: Entry[], ops: Op[]): FileDiff {
  const changed = ops.flatMap((op, index) => (op.type === 'eq' ? [] : [index]))
  if (changed.length === 0) return { status: 'empty' }
  const ranges: Array<[number, number]> = []
  for (const index of changed) {
    const from = Math.max(0, index - CONTEXT)
    const to = Math.min(ops.length - 1, index + CONTEXT)
    const last = ranges[ranges.length - 1]
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to)
    else ranges.push([from, to])
  }
  let additions = 0
  let deletions = 0
  const hunks: DiffHunk[] = ranges.map(([from, to]) => {
    const lines: DiffLine[] = []
    let oldStart = 0
    let newStart = 0
    let oldLines = 0
    let newLines = 0
    for (let index = from; index <= to; index++) {
      const op = ops[index]!
      const old = op.oi === undefined ? undefined : oldEntries[op.oi]
      const next = op.ni === undefined ? undefined : newEntries[op.ni]
      if (op.type !== 'add' && old && oldStart === 0) oldStart = old.line
      if (op.type !== 'del' && next && newStart === 0) newStart = next.line
      if (op.type === 'eq') {
        lines.push({ type: 'context', oldNo: old!.line, newNo: next!.line, text: next!.shown })
        oldLines++
        newLines++
      } else if (op.type === 'del') {
        lines.push({ type: 'del', oldNo: old!.line, text: old!.shown })
        oldLines++
        deletions++
      } else {
        lines.push({ type: 'add', newNo: next!.line, text: next!.shown })
        newLines++
        additions++
      }
    }
    const header = `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@`
    return { header, oldStart, oldLines, newStart, newLines, lines }
  })
  return { status: 'text', hunks, additions, deletions }
}

const isWhole = (text: string) => text.trimStart().startsWith('$ANSIBLE_VAULT;')

/**
 * The diff of one file's two states with encrypted values shown as `••••••••` (or in the clear,
 * with `reveal`). A fully encrypted file is decrypted for the comparison in memory; the plain text
 * is never written anywhere. The comparison looks at the real values, so a changed secret shows as
 * a changed line even though both sides look alike.
 */
export async function vaultDiff(
  before: string | undefined,
  after: string,
  deps: VaultDiffDeps,
  reveal: boolean,
): Promise<VaultDiffResult> {
  const old = before ?? ''
  if (!old.includes('$ANSIBLE_VAULT;') && !after.includes('$ANSIBLE_VAULT;')) {
    return { status: 'plain' }
  }
  const locked = new Set<string>()
  const whole = isWhole(old) || isWhole(after)
  const side = async (text: string): Promise<Entry[] | { id: string }> => {
    if (!whole) return inlineEntries(text, deps, reveal, locked)
    let plain = text
    if (isWhole(text)) {
      const answer = await deps.decrypt(text)
      if (answer.status !== 'ok') {
        return { id: 'id' in answer ? answer.id : (parseVaultHeader(text)?.id ?? 'default') }
      }
      plain = answer.text
    }
    return plain.split(/\r?\n/).map((line, index) => ({
      key: line,
      shown: reveal ? line : maskLine(line),
      line: index + 1,
    }))
  }
  const oldSide = before === undefined ? [] : await side(old)
  const newSide = await side(after)
  for (const each of [oldSide, newSide])
    if (!Array.isArray(each)) return { status: 'locked', id: each.id }
  const oldEntries = oldSide as Entry[]
  const newEntries = newSide as Entry[]
  const ops = compare(
    oldEntries.map((entry) => entry.key),
    newEntries.map((entry) => entry.key),
  )
  if (!ops)
    return {
      status: 'ok',
      diff: { status: 'too-large' },
      encrypted: whole ? 'file' : 'values',
      lockedIds: [...locked],
      revealed: reveal,
    }
  return {
    status: 'ok',
    diff: toDiff(oldEntries, newEntries, ops),
    encrypted: whole ? 'file' : 'values',
    lockedIds: [...locked],
    revealed: reveal,
  }
}
