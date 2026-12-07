import { describe, expect, it } from 'vitest'
import type { ModuleEntry } from '@shared/modules'
import { ModuleSearch } from './search'

const entry = (
  name: string,
  shortDescription: string,
  type: ModuleEntry['type'] = 'module',
): ModuleEntry => ({
  name,
  type,
  collection: name.split('.').slice(0, -1).join('.'),
  shortDescription,
})

const entries = [
  entry('ansible.builtin.copy', 'Copy files to remote locations'),
  entry('ansible.builtin.template', 'Template a file out to a target host'),
  entry('ansible.builtin.file', 'Manage files and file properties'),
  entry('ansible.builtin.apt', 'Manages apt-packages'),
  entry('ansible.windows.win_copy', 'Copies files to remote locations on Windows hosts'),
  entry('community.general.copy_from_remote', 'Something unrelated to the word'),
  entry('community.general.apk', 'Manages apk packages'),
  entry('ansible.builtin.file', 'The file lookup', 'lookup'),
]
const texts = new Map([
  ['ansible.builtin.template', 'Templates are processed by Jinja2. Works like copy but renders.'],
])
const search = new ModuleSearch(entries, texts)
const names = (query: string, options = {}) =>
  search.search(query, { limit: 20, ...options }).hits.map((hit) => `${hit.type}:${hit.name}`)

describe('ModuleSearch', () => {
  it('finds a module by the last part of its name, best first', () => {
    expect(names('copy')[0]).toBe('module:ansible.builtin.copy')
  })

  it('weighs the name above the short description above the text', () => {
    const found = names('copy')
    expect(found.indexOf('module:ansible.builtin.copy')).toBeLessThan(
      found.indexOf('module:ansible.windows.win_copy'),
    )
    // A module that only talks about it in the text comes after one that has it in the short description.
    expect(found.indexOf('module:ansible.windows.win_copy')).toBeLessThan(
      found.indexOf('module:ansible.builtin.template'),
    )
    expect(found).toContain('module:ansible.builtin.template')
  })

  it('finds a word typed halfway, and forgives a typing error in a longer word', () => {
    expect(names('tem')).toContain('module:ansible.builtin.template')
    expect(names('templete')).toContain('module:ansible.builtin.template')
    expect(names('pakages')).toContain('module:community.general.apk')
  })

  it('wants every word, in any order', () => {
    expect(names('files remote')).toEqual(
      expect.arrayContaining(['module:ansible.builtin.copy', 'module:ansible.windows.win_copy']),
    )
    expect(names('files remote')).not.toContain('module:ansible.builtin.apt')
    expect(names('zzzz')).toEqual([])
  })

  it('finds by the name of the collection as well', () => {
    expect(names('windows')).toEqual(['module:ansible.windows.win_copy'])
  })

  it('filters by collection and by kind', () => {
    expect(names('template', { collection: 'ansible.windows' })).toEqual([])
    expect(names('copy', { collection: 'ansible.windows' })).toEqual([
      'module:ansible.windows.win_copy',
    ])
    expect(names('file', { type: 'lookup' })).toEqual(['lookup:ansible.builtin.file'])
  })

  it('lists everything in order of the names when there are no words, with the number of matches', () => {
    const all = search.search('', { limit: 3 })
    expect(all.total).toBe(entries.length)
    expect(all.hits.map((hit) => hit.name)).toEqual([
      'ansible.builtin.apt',
      'ansible.builtin.copy',
      'ansible.builtin.file',
    ])
    expect(search.search('  ', { limit: 5, collection: 'community.general' }).total).toBe(2)
  })

  it('counts the collections for the filter', () => {
    expect(search.collections()).toEqual([
      { name: 'ansible.builtin', count: 5 },
      { name: 'ansible.windows', count: 1 },
      { name: 'community.general', count: 2 },
    ])
  })

  it('answers in under 50 ms with the size of a big installation (8000 entries, with texts)', () => {
    const words = [
      'file',
      'user',
      'cloud',
      'network',
      'package',
      'service',
      'copy',
      'cron',
      'disk',
      'host',
    ]
    const big: ModuleEntry[] = []
    const bigTexts = new Map<string, string>()
    for (let i = 0; i < 8000; i++) {
      const name = `collection${i % 90}.sub.module_${words[i % 10]}_${i}`
      big.push(entry(name, `Manage ${words[i % 10]} things ${words[(i * 7) % 10]} for number ${i}`))
      bigTexts.set(name, `${words[(i * 3) % 10]} ${words[(i * 5) % 10]} `.repeat(120))
    }
    const index = new ModuleSearch(big, bigTexts)
    for (const query of ['file', 'copy user', 'packge servise', 'cloud disk host', 'mod']) {
      index.search(query, { limit: 200 })
      const started = performance.now()
      index.search(query, { limit: 200 })
      expect(performance.now() - started).toBeLessThan(50)
    }
  })
})
