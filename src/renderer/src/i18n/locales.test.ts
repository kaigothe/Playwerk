import { describe, expect, it } from 'vitest'
import de from './locales/de.json'
import en from './locales/en.json'

/** Flattens nested translation objects into dotted keys: { a: { b: 'x' } } → ['a.b']. */
function keys(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'object' && child !== null
      ? keys(child as object, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  )
}

/** Returns the {{placeholders}} used in every translation, keyed by dotted key. */
function placeholders(value: object): Record<string, string[]> {
  const flat: Record<string, string[]> = {}
  for (const key of keys(value)) {
    const text = key.split('.').reduce<unknown>((node, part) => (node as never)[part], value)
    flat[key] = [...String(text).matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1] ?? '').sort()
  }
  return flat
}

describe('translations', () => {
  it('have the same keys in German and English', () => {
    expect(keys(en).sort()).toEqual(keys(de).sort())
  })

  it('use the same placeholders in German and English', () => {
    expect(placeholders(en)).toEqual(placeholders(de))
  })
})
