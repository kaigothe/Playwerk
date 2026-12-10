import { describe, expect, it } from 'vitest'
import type { GitChange } from '@shared/git'
import { findBulkFolders } from './bulk-folders'

const fresh = (path: string): GitChange => ({
  path,
  kind: 'untracked',
  staged: false,
  unstaged: true,
})
const many = (folder: string, count: number) =>
  Array.from({ length: count }, (_, i) => fresh(`${folder}/f${i}.yml`))

describe('findBulkFolders', () => {
  it('finds nothing when there are few new files', () => {
    expect(findBulkFolders([...many('roles/a', 50), fresh('site.yml')])).toEqual([])
  })

  it('takes the topmost folder over the limit, not each folder below it', () => {
    const changes = [
      ...many('.ansible/collections/ansible_collections/a', 150),
      ...many('.ansible/collections/ansible_collections/b', 150),
      fresh('site.yml'),
    ]
    const found = findBulkFolders(changes)
    expect(found.map((each) => each.folder)).toEqual(['.ansible'])
    expect(found[0]!.paths).toHaveLength(300)
  })

  it('leaves small folders and other kinds of change alone', () => {
    const changes: GitChange[] = [
      ...many('cache', 250),
      ...many('roles/web', 5),
      { path: 'a.yml', kind: 'modified', staged: false, unstaged: true },
    ]
    const found = findBulkFolders(changes)
    expect(found.map((each) => each.folder)).toEqual(['cache'])
    expect(found[0]!.paths).toHaveLength(250)
  })

  it('does not group files at the top level of the project', () => {
    expect(findBulkFolders(Array.from({ length: 300 }, (_, i) => fresh(`f${i}.yml`)))).toEqual([])
  })

  it('finds several big folders', () => {
    const found = findBulkFolders([...many('b-cache', 210), ...many('a-cache', 220)])
    expect(found.map((each) => each.folder)).toEqual(['a-cache', 'b-cache'])
  })
})
