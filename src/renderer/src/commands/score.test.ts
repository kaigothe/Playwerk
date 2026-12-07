import { describe, expect, it } from 'vitest'
import { rankItems, scoreItem, scoreWord, type Rankable } from './score'

const item = (id: string, title: string, rest: Partial<Rankable> = {}): Rankable => ({
  id,
  title,
  category: 'Befehl',
  ...rest,
})

describe('scoreWord', () => {
  it('finds a word where it stands, best at the start of the text or of a word', () => {
    const start = scoreWord('inv', 'Inventar neu laden')!
    const middle = scoreWord('inv', 'Das Inventar')!
    const inside = scoreWord('ven', 'Inventar')!
    expect(start).toBeGreaterThan(middle)
    expect(middle).toBeGreaterThan(inside)
  })

  it('finds letters that follow each other with gaps, and nothing when they do not', () => {
    expect(scoreWord('gi', 'Gehe zu: Inventar')).toBeDefined()
    expect(scoreWord('xyz', 'Inventar')).toBeUndefined()
    expect(scoreWord('rn', 'Inventar')).toBeUndefined() // r before n? "inventar": n comes before r
  })

  it('does not care for case, and an exact text beats a longer one', () => {
    expect(scoreWord('EDITOR', 'editor')).toBe(scoreWord('editor', 'EDITOR'))
    expect(scoreWord('editor', 'editor')!).toBeGreaterThan(scoreWord('editor', 'editor öffnen')!)
  })
})

describe('scoreItem', () => {
  const goto = item('a', 'Gehe zu: Inventar', { keywords: 'server hosts' })

  it('needs every word, in any order, in the title or the other texts', () => {
    expect(scoreItem('inventar gehe', goto)).toBeDefined()
    expect(scoreItem('hosts inv', goto)).toBeDefined()
    expect(scoreItem('inventar xyz', goto)).toBeUndefined()
    expect(scoreItem('befehl', goto)).toBeDefined() // the category
  })

  it('weighs the title above the other texts', () => {
    const inTitle = item('t', 'Terminal öffnen')
    const inKeywords = item('k', 'Verbinden', { keywords: 'terminal' })
    expect(scoreItem('terminal', inTitle)!).toBeGreaterThan(scoreItem('terminal', inKeywords)!)
  })
})

describe('rankItems', () => {
  const items = [
    item('editor', 'Gehe zu: Editor'),
    item('inventory', 'Gehe zu: Inventar'),
    item('save', 'Datei speichern'),
    item('theme', 'Hell oder dunkel umschalten'),
  ]

  it('without a query: the used-last first, the latest at the top, then the rest as given', () => {
    expect(rankItems(items, '', ['theme', 'editor']).map((i) => i.id)).toEqual([
      'theme',
      'editor',
      'inventory',
      'save',
    ])
    expect(rankItems(items, '  ', []).map((i) => i.id)).toEqual([
      'editor',
      'inventory',
      'save',
      'theme',
    ])
  })

  it('ignores used-last ids that are not there (a file that was deleted)', () => {
    expect(rankItems(items, '', ['gone', 'save']).map((i) => i.id)).toEqual([
      'save',
      'editor',
      'inventory',
      'theme',
    ])
  })

  it('with a query: only what matches, the best first, "inventar" before others', () => {
    expect(rankItems(items, 'inventar', []).map((i) => i.id)).toEqual(['inventory'])
    expect(rankItems(items, 'gehe', []).map((i) => i.id)).toEqual(['editor', 'inventory'])
    expect(rankItems(items, 'zzz', [])).toEqual([])
  })

  it('lets a used-last entry come first when two fit equally well', () => {
    expect(rankItems(items, 'gehe', ['inventory']).map((i) => i.id)).toEqual([
      'inventory',
      'editor',
    ])
  })

  it('is fast with the files of a big project (20000 entries)', () => {
    const many = Array.from({ length: 20000 }, (_, n) =>
      item(`f${n}`, `file_${n}.yml`, { hint: `roles/role${n % 50}/tasks` }),
    )
    const started = performance.now()
    rankItems(many, 'role12 tasks yml', [])
    expect(performance.now() - started).toBeLessThan(300)
  })
})
