import { describe, expect, it } from 'vitest'
import type { BranchInfo } from '@shared/git'
import { groupBranches } from './branch-groups'

const branch = (name: string, extra: Partial<BranchInfo> = {}): BranchInfo => ({
  name,
  remote: false,
  current: false,
  sha: 'a',
  date: '2026-01-01T00:00:00Z',
  ...extra,
})

describe('groupBranches', () => {
  it('puts main first, the five newest next and the rest under other', () => {
    const list = [
      branch('main', { current: true }),
      ...Array.from({ length: 7 }, (_, i) =>
        branch(`f${i}`, { date: `2026-02-0${i + 1}T00:00:00Z` }),
      ),
    ]
    const groups = groupBranches(list, '')
    expect(groups.standard.map((e) => e.name)).toEqual(['main'])
    expect(groups.recent.map((e) => e.name)).toEqual(['f6', 'f5', 'f4', 'f3', 'f2'])
    expect(groups.other.map((e) => e.name)).toEqual(['f1', 'f0'])
  })

  it('lists a remote branch once, only when there is no local one', () => {
    const groups = groupBranches(
      [
        branch('main'),
        branch('origin/main', { remote: true }),
        branch('origin/HEAD', { remote: true }),
        branch('origin/topic', { remote: true }),
      ],
      '',
    )
    expect(groups.standard).toHaveLength(1)
    expect(groups.other.map((e) => [e.name, e.remoteOnly])).toEqual([['topic', true]])
  })

  it('filters by a case-insensitive part of the name', () => {
    const groups = groupBranches([branch('main'), branch('Feature/Login'), branch('fix')], 'LOGIN')
    expect([...groups.standard, ...groups.recent, ...groups.other].map((e) => e.name)).toEqual([
      'Feature/Login',
    ])
  })
})
