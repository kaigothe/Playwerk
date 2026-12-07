/*
 * Ranking for the command palette: a few typed letters find "Gehe zu: Inventar" by `inv`, by
 * `gi`, or by `inventar gehe`. All words of the query must be found; a word is found where its
 * letters follow each other in the text, better where they stand together, at the start of the
 * text or of a word.
 */

export interface Rankable {
  id: string
  title: string
  /** What kind of thing it is ("Befehl", "Datei", ...): searched too, but weighs little. */
  category: string
  /** Further text: a folder, a description. */
  hint?: string
  keywords?: string
}

const isBoundary = (text: string, index: number): boolean =>
  index === 0 || /[\s/._\-:]/.test(text[index - 1]!)

/** How well one word fits a text; undefined when its letters do not follow each other in the text. */
export function scoreWord(word: string, text: string): number | undefined {
  const w = word.toLowerCase()
  const t = text.toLowerCase()
  if (w === '') return 0
  const at = t.indexOf(w)
  if (at !== -1) {
    // The word as it is: the best case; at the start or at a word's start better still.
    return (
      100 +
      (at === 0 ? 60 : 0) +
      (isBoundary(t, at) ? 30 : 0) -
      Math.min(at, 40) * 0.5 +
      (t === w ? 40 : 0)
    )
  }
  // The letters one after the other, with gaps.
  let score = 20
  let from = 0
  let previous = -2
  for (const letter of w) {
    const index = t.indexOf(letter, from)
    if (index === -1) return undefined
    score += index === previous + 1 ? 8 : 0
    score += isBoundary(t, index) ? 6 : 0
    score -= Math.min(index - from, 10) * 0.5
    previous = index
    from = index + 1
  }
  return Math.max(score, 1)
}

/** The score of an item for a query (words separated by spaces), or undefined when it does not match. */
export function scoreItem(query: string, item: Rankable): number | undefined {
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 0
  let total = 0
  for (const word of words) {
    const candidates = [
      scoreWord(word, item.title),
      item.hint === undefined ? undefined : scoreWord(word, item.hint),
      item.keywords === undefined ? undefined : scoreWord(word, item.keywords),
      scoreWord(word, item.category),
    ]
    // The title weighs most; a match in the other texts counts for less.
    const weights = [3, 1.5, 1.5, 1]
    let best: number | undefined
    candidates.forEach((score, index) => {
      if (score === undefined) return
      const weighted = score * weights[index]!
      if (best === undefined || weighted > best) best = weighted
    })
    if (best === undefined) return undefined
    total += best
  }
  return total
}

/**
 * The items that match the query, best first. Without a query: the recently used ones first (the
 * latest at the top), then the rest in the order given. With a query a recently used item gets a
 * little help, so it comes before one that fits equally well.
 */
export function rankItems<T extends Rankable>(
  items: readonly T[],
  query: string,
  recent: readonly string[],
): T[] {
  const recency = (id: string): number => {
    const index = recent.indexOf(id)
    return index === -1 ? -1 : index
  }
  if (query.trim() === '') {
    const used = recent
      .map((id) => items.find((item) => item.id === id))
      .filter((item): item is T => item !== undefined)
    const rest = items.filter((item) => recency(item.id) === -1)
    return [...used, ...rest]
  }
  const scored: Array<{ item: T; score: number }> = []
  for (const item of items) {
    const score = scoreItem(query, item)
    if (score === undefined) continue
    const index = recency(item.id)
    scored.push({ item, score: score + (index === -1 ? 0 : 20 - index) })
  }
  return scored
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
    .map((entry) => entry.item)
}
