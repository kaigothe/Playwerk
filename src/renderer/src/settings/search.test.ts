import { describe, expect, it } from 'vitest'
import { matchesQuery, queryWords } from './search'

describe('matchesQuery', () => {
  it('matches everything for an empty query', () => {
    expect(matchesQuery('Automatisch speichern', '')).toBe(true)
    expect(matchesQuery('Automatisch speichern', '   ')).toBe(true)
  })

  it('ignores upper and lower case', () => {
    expect(matchesQuery('Automatisch speichern', 'AUTOMAT')).toBe(true)
    expect(matchesQuery('automatisch speichern', 'Speichern')).toBe(true)
  })

  it('finds umlauts written out and with the accent removed', () => {
    expect(matchesQuery('Größe der Schrift', 'groesse')).toBe(true)
    expect(matchesQuery('Größe der Schrift', 'grosse')).toBe(true)
    expect(matchesQuery('Größe der Schrift', 'größe')).toBe(true)
    expect(matchesQuery('Benachrichtigen, wenn voll', 'benachrichtigen')).toBe(true)
    expect(matchesQuery('Läufe aufbewahren', 'laeufe')).toBe(true)
    expect(matchesQuery('Läufe aufbewahren', 'laufe')).toBe(true)
    expect(matchesQuery('naïve café', 'naive cafe')).toBe(true)
  })

  it('needs every word of the query, in any order', () => {
    expect(matchesQuery('Tage, die der Run-Verlauf aufbewahrt wird', 'verlauf tage')).toBe(true)
    expect(matchesQuery('Tage, die der Run-Verlauf aufbewahrt wird', 'verlauf git')).toBe(false)
  })

  it('does not match what is not there', () => {
    expect(matchesQuery('Automatisch speichern', 'xyz')).toBe(false)
  })
})

describe('queryWords', () => {
  it('splits at spaces and drops empty parts', () => {
    expect(queryWords('  auto   save ')).toEqual(['auto', 'save'])
  })
})
