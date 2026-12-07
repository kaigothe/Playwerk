import MiniSearch from 'minisearch'
import type { ModuleEntry, PluginType } from '@shared/modules'

interface Doc {
  id: number
  /** The last part of the name (`copy`): the strongest. */
  key: string
  name: string
  short: string
  text: string
  collection: string
  type: PluginType
}

const tokenize = (text: string): string[] => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** What is found weighs in this order: the name of the module, its full name, the short description, the text. */
const BOOST = { key: 8, name: 2, short: 3, text: 1 }

export interface SearchOptions {
  collection?: string
  type?: PluginType
  limit: number
}

/**
 * Full-text search over the entries of the explorer, in memory. Typing errors are forgiven for
 * longer words (one wrong letter in five), a word typed halfway finds the whole, and all words
 * must be found. Modules and `ansible.builtin` come before the rest when the score is close.
 */
export class ModuleSearch {
  private readonly index: MiniSearch<Doc>
  private readonly docs: Doc[]
  readonly entries: ModuleEntry[]

  constructor(entries: ModuleEntry[], texts: ReadonlyMap<string, string> = new Map()) {
    this.entries = entries
    this.docs = entries.map((entry, id) => ({
      id,
      key: entry.name.split('.').pop() ?? entry.name,
      name: entry.name,
      short: entry.shortDescription,
      text: texts.get(entry.name) ?? '',
      collection: entry.collection,
      type: entry.type,
    }))
    this.index = new MiniSearch<Doc>({
      fields: ['key', 'name', 'short', 'text'],
      storeFields: ['collection', 'type'],
      tokenize,
      processTerm: (term) => term.toLowerCase(),
    })
    this.index.addAll(this.docs)
  }

  get size(): number {
    return this.docs.length
  }

  /** The collections and how many entries each has. */
  collections(): Array<{ name: string; count: number }> {
    const counts = new Map<string, number>()
    for (const entry of this.entries)
      counts.set(entry.collection, (counts.get(entry.collection) ?? 0) + 1)
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  search(query: string, options: SearchOptions): { hits: ModuleEntry[]; total: number } {
    const accepts = (doc: { collection: string; type: PluginType }) =>
      (!options.collection || doc.collection === options.collection) &&
      (!options.type || doc.type === options.type)

    if (tokenize(query).length === 0) {
      // No words: everything that passes the filters, in order of the names.
      const all = this.entries.filter(accepts).sort((a, b) => a.name.localeCompare(b.name))
      return { hits: all.slice(0, options.limit), total: all.length }
    }
    const results = this.index.search(query, {
      boost: BOOST,
      prefix: true,
      fuzzy: (term) => (term.length >= 5 ? 0.2 : false),
      combineWith: 'AND',
      filter: (result) =>
        accepts({
          collection: result['collection'] as string,
          type: result['type'] as PluginType,
        }),
      boostDocument: (_id, _term, stored) =>
        (stored?.['type'] === 'module' ? 1 : 0.8) *
        (stored?.['collection'] === 'ansible.builtin' ? 1.3 : 1),
    })
    return {
      hits: results.slice(0, options.limit).map((result) => this.entries[result.id as number]!),
      total: results.length,
    }
  }
}
