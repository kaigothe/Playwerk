import type { RunEvent } from './run'
import type { RunDifference } from './history'

/*
 * Two runs side by side: which task came out differently on which host. A result is the status
 * of one task for one host (and loop item); a task name that occurs twice is told apart by its
 * order. Pure, so that it can be tested with recorded events.
 */

const SEPARATOR = '\u0000'

/** `task|host|item|n` → status. */
function results(
  events: RunEvent[],
): Map<string, { label: [string, string, string | undefined]; status: string }> {
  const out = new Map<string, { label: [string, string, string | undefined]; status: string }>()
  const seen = new Map<string, number>()
  for (const event of events) {
    if (event.type !== 'ansible' || event.event.type !== 'host-result') continue
    const { task, host, item, status, ignored } = event.event
    const base = [task, host, item ?? ''].join(SEPARATOR)
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    out.set(`${base}${SEPARATOR}${n}`, {
      label: [task, host, item],
      status: ignored && status === 'failed' ? 'failed (ignored)' : status,
    })
  }
  return out
}

export function compareRuns(a: RunEvent[], b: RunEvent[]): RunDifference[] {
  const left = results(a)
  const right = results(b)
  const keys = [...left.keys()]
  for (const key of right.keys()) if (!left.has(key)) keys.push(key)
  const differences: RunDifference[] = []
  for (const key of keys) {
    const x = left.get(key)
    const y = right.get(key)
    if (x?.status === y?.status) continue
    const [task, host, item] = (x ?? y)!.label
    differences.push({ task, host, item, a: x?.status, b: y?.status })
  }
  return differences
}
