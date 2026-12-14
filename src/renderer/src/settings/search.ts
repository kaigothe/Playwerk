/*
 * The search of the settings (M8-02): case does not matter, nor do umlauts (`groesse` finds
 * "Größe", and so does `grosse`), and every word of the query must occur somewhere.
 */

const REPLACEMENTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }

/** Two spellings of a text: umlauts written out (ä → ae) and accents removed (ä → a). */
export function foldText(text: string): [string, string] {
  const lower = text.toLowerCase().normalize('NFC')
  const written = lower.replace(/[äöüß]/g, (char) => REPLACEMENTS[char] ?? char)
  const stripped = lower.replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '')
  return [written, stripped]
}

export function queryWords(query: string): string[] {
  return query
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0)
}

/** True when every word of the query occurs in the text. An empty query matches everything. */
export function matchesQuery(text: string, query: string): boolean {
  const words = queryWords(query)
  if (words.length === 0) return true
  const haystack = foldText(text)
  return words.every((word) => {
    const needle = foldText(word)
    return haystack[0].includes(needle[0]) || haystack[1].includes(needle[1])
  })
}
