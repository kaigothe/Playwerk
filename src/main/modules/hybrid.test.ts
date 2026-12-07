import { describe, expect, it } from 'vitest'
import { mergeRankings } from './hybrid'

const words = (...keys: string[]) => keys.map((key) => ({ key }))
const meaning = (...pairs: Array<[string, number]>) => pairs.map(([key, score]) => ({ key, score }))

describe('merging the search by words and by meaning', () => {
  it('puts what is high in both lists first, then what only one list has', () => {
    const { keys } = mergeRankings(words('a', 'b', 'c'), meaning(['c', 0.9], ['a', 0.8]))
    // a: first by words and second by meaning; c: third and first; b: only second by words.
    expect(keys).toEqual(['a', 'c', 'b'])
  })

  it('is the list by meaning when the words find nothing (a request in everyday language)', () => {
    const { keys, onlyMeaning } = mergeRankings(
      [],
      meaning(['copy', 0.52], ['file', 0.4], ['user', 0.31]),
    )
    expect(keys).toEqual(['copy', 'file', 'user'])
    expect([...onlyMeaning]).toEqual(['copy', 'file', 'user'])
  })

  it('leaves out what the meaning finds only weakly', () => {
    const { keys } = mergeRankings([], meaning(['a', 0.5], ['b', 0.26], ['c', 0.1]))
    expect(keys).toEqual(['a'])
  })

  it('keeps what only the words find, after what both find', () => {
    const { keys, onlyMeaning } = mergeRankings(words('x', 'y'), meaning(['y', 0.8], ['z', 0.7]))
    expect(keys[0]).toBe('y')
    expect(keys).toContain('x')
    expect(keys).toContain('z')
    expect([...onlyMeaning]).toEqual(['z'])
  })

  it('is the list by words without meaning', () => {
    expect(mergeRankings(words('a', 'b'), []).keys).toEqual(['a', 'b'])
  })

  it('keeps at most a number of entries that only the meaning found, the best ones', () => {
    const many = meaning(
      ...Array.from({ length: 40 }, (_, i): [string, number] => [`m${i}`, 0.9 - i * 0.001]),
    )
    const { keys } = mergeRankings(words('w1', 'w2'), many, {
      onlyMeaningLimit: 3,
      semanticLimit: 40,
    })
    expect(keys.filter((k) => k.startsWith('m'))).toEqual(['m0', 'm1', 'm2'])
    expect(keys).toContain('w1')
  })

  it('looks at no more hits by meaning than asked for', () => {
    const many = meaning(
      ...Array.from({ length: 50 }, (_, i): [string, number] => [`m${i}`, 0.9 - i * 0.001]),
    )
    expect(mergeRankings([], many, { semanticLimit: 5, onlyMeaningLimit: 99 }).keys).toHaveLength(5)
  })

  it('is the same for the same input', () => {
    const a = mergeRankings(words('a', 'b'), meaning(['b', 0.5], ['a', 0.5]))
    const b = mergeRankings(words('a', 'b'), meaning(['b', 0.5], ['a', 0.5]))
    expect(a.keys).toEqual(b.keys)
  })
})
