import { describe, expect, it } from 'vitest'
import { syncState } from './sync-state'

const status = (extra: object = {}) => ({ isRepo: true, files: {}, dirtyDirs: [], ...extra })

describe('syncState', () => {
  it('offers the step that fits', () => {
    expect(syncState(status({ branch: 'main' }), 0)).toEqual({ kind: 'connect' })
    expect(syncState(status({ branch: 'main' }), 1)).toEqual({ kind: 'publish' })
    expect(syncState(status({ upstream: 'origin/main', ahead: 0, behind: 0 }), 1)).toEqual({
      kind: 'fetch',
    })
    expect(syncState(status({ upstream: 'origin/main', ahead: 2, behind: 0 }), 1)).toEqual({
      kind: 'push',
      ahead: 2,
    })
    expect(syncState(status({ upstream: 'origin/main', ahead: 2, behind: 3 }), 1)).toEqual({
      kind: 'pull',
      behind: 3,
    })
  })
})
