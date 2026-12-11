import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clearSecrets, registerSecret } from '../log'
import {
  formatCrashReport,
  MAX_REPORTS,
  ReloadLimiter,
  writeCrashReport,
  type CrashContext,
} from './reports'

const context: CrashContext = {
  version: '0.3.0',
  electron: '45.6.0',
  platform: 'darwin',
  arch: 'arm64',
  home: '/Users/ada',
}
let dir: string
afterEach(async () => {
  clearSecrets()
  if (dir) await rm(dir, { recursive: true, force: true })
})

describe('formatCrashReport', () => {
  it('names the facts, hides the home folder and registered secrets', () => {
    registerSecret('s3cret-vault-pass')
    const text = formatCrashReport(
      {
        kind: 'uncaught-exception',
        reason: 'Error',
        detail: 'Error: boom\n at /Users/ada/Projekte/x/file.ts:1 with s3cret-vault-pass',
      },
      context,
      new Date('2026-12-11T10:00:00Z'),
    )
    expect(text).toContain('Version: 0.3.0 (Electron 45.6.0, darwin arm64)')
    expect(text).toContain('Kind: uncaught-exception')
    expect(text).toContain('~/Projekte/x/file.ts:1')
    expect(text).not.toContain('/Users/ada')
    expect(text).not.toContain('s3cret-vault-pass')
    expect(text).toContain('stays on this computer')
  })

  it('cuts a very long detail', () => {
    const text = formatCrashReport(
      { kind: 'renderer', reason: 'oom', detail: 'x'.repeat(50_000) },
      context,
      new Date(),
    )
    expect(text.length).toBeLessThan(9000)
  })
})

describe('writeCrashReport', () => {
  it('writes a file and keeps only the newest reports', async () => {
    dir = await mkdtemp(join(tmpdir(), 'pw-crash-'))
    for (let i = 0; i < MAX_REPORTS + 5; i++) {
      await writeCrashReport(
        dir,
        { kind: 'renderer', reason: 'crashed' },
        context,
        new Date(Date.UTC(2026, 11, 1, 0, 0, i)),
      )
    }
    const names = (await readdir(dir)).sort()
    expect(names).toHaveLength(MAX_REPORTS)
    expect(names[0]).toContain('00-00-05Z')
    expect(await readFile(join(dir, names[0]!), 'utf8')).toContain('Reason: crashed')
  })
})

describe('ReloadLimiter', () => {
  it('allows a few reloads a minute, then refuses until time has passed', () => {
    const limiter = new ReloadLimiter(3, 60_000)
    expect([0, 1, 2, 3].map((n) => limiter.allow(1000 + n))).toEqual([true, true, true, false])
    expect(limiter.allow(1000 + 61_000)).toBe(true)
  })
})
