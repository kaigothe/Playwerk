const KEY = 'playwerk.recentCommands'
export const MAX_RECENT = 8

/** The ids of the entries used last, the latest first. */
export function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string').slice(0, MAX_RECENT)
      : []
  } catch {
    return []
  }
}

/** Puts an id at the front; returns the new list. */
export function rememberRecent(id: string): string[] {
  const next = [id, ...readRecent().filter((other) => other !== id)].slice(0, MAX_RECENT)
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Not kept: the palette works without it.
  }
  return next
}
