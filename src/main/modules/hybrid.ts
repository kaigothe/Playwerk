/*
 * Two ranked lists (by words, by meaning) become one. A hit that stands high in both comes first
 * (reciprocal rank fusion); what only the meaning finds is kept when it is similar enough; what
 * only the words find stays too. With no hit by words (a request in everyday language) the list
 * is the one by meaning.
 */

export interface Ranked {
  key: string
}

export interface SemanticHit extends Ranked {
  /** Cosine similarity of the request and the module's text. */
  score: number
}

/** Rank constant of the fusion: the larger, the less the very first places count. */
const K = 60

export interface MergeOptions {
  /** The meaning only counts from this similarity on. */
  minScore: number
  /** How many hits by meaning are looked at. */
  semanticLimit: number
  /** The weight of the list by meaning against the one by words (1). */
  semanticWeight: number
  /**
   * At most this many entries that only the meaning found are kept. The similarity of a nonsense
   * request is as high as that of a weak good one, so a threshold alone cannot keep the list free of noise.
   */
  onlyMeaningLimit: number
}

/** 0.27: the weakest right answers of the test set (everyday requests for core modules) have 0.24 to 0.3. */
export const DEFAULT_MERGE: MergeOptions = {
  minScore: 0.27,
  semanticLimit: 30,
  semanticWeight: 1,
  onlyMeaningLimit: 15,
}

/** The keys, best first, and which of them the meaning alone brought in. */
export function mergeRankings(
  byWords: readonly Ranked[],
  byMeaning: readonly SemanticHit[],
  options: Partial<MergeOptions> = {},
): { keys: string[]; onlyMeaning: Set<string> } {
  const { minScore, semanticLimit, semanticWeight, onlyMeaningLimit } = {
    ...DEFAULT_MERGE,
    ...options,
  }
  const meaning = byMeaning.filter((hit) => hit.score >= minScore).slice(0, semanticLimit)
  const scores = new Map<string, number>()
  byWords.forEach((hit, rank) => scores.set(hit.key, 1 / (K + rank + 1)))
  meaning.forEach((hit, rank) =>
    scores.set(hit.key, (scores.get(hit.key) ?? 0) + semanticWeight / (K + rank + 1)),
  )
  const words = new Set(byWords.map((hit) => hit.key))
  const onlyMeaning = new Set<string>()
  const keys: string[] = []
  for (const [key] of [...scores.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )) {
    if (!words.has(key)) {
      if (onlyMeaning.size >= onlyMeaningLimit) continue
      onlyMeaning.add(key)
    }
    keys.push(key)
  }
  return { keys, onlyMeaning }
}
