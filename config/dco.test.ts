import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commitsWithoutSignoff, type CommitInfo } from './dco'

const commit = (message: string, parents = 1): CommitInfo => ({
  sha: 'abc1234567',
  subject: message.split('\n')[0] ?? '',
  parents,
  message,
})

describe('commitsWithoutSignoff', () => {
  it('accepts a commit with a Signed-off-by line, also after other trailers', () => {
    expect(
      commitsWithoutSignoff([
        commit('feat: a\n\nSigned-off-by: Ada Lovelace <ada@example.org>\n'),
        commit(
          'fix: b\n\nbody\n\nSigned-off-by: Ada <ada@example.org>\nCo-Authored-By: X <x@y.z>\n',
        ),
      ]),
    ).toEqual([])
  })

  it('reports a commit without one, or with a malformed one', () => {
    const bad = [
      commit('feat: no sign-off'),
      commit('feat: no address\n\nSigned-off-by: Ada Lovelace'),
      commit('feat: quoted\n\n> Signed-off-by is needed'),
    ]
    expect(commitsWithoutSignoff(bad)).toHaveLength(3)
  })

  it('does not check merge commits', () => {
    expect(commitsWithoutSignoff([commit('Merge pull request #1', 2)])).toEqual([])
  })
})

describe('the command line', () => {
  const run = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
    })

  it('fails for a range with an unsigned commit and passes when it is signed', () => {
    const repo = mkdtempSync(join(tmpdir(), 'pw-dco-'))
    try {
      run(repo, 'init', '-q', '-b', 'main')
      run(repo, 'config', 'user.name', 'T')
      run(repo, 'config', 'user.email', 't@example.org')
      writeFileSync(join(repo, 'a'), '1')
      run(repo, 'add', '.')
      run(repo, 'commit', '-q', '-m', 'base')
      const base = run(repo, 'rev-parse', 'HEAD').trim()
      writeFileSync(join(repo, 'a'), '2')
      run(repo, 'commit', '-q', '-am', 'unsigned change')
      const script = resolve(import.meta.dirname, 'dco.ts')
      const check = () =>
        execFileSync(process.execPath, [script, base, 'HEAD'], {
          cwd: repo,
          encoding: 'utf8',
          stdio: 'pipe',
        })
      expect(check).toThrow(/unsigned change/)
      run(repo, 'commit', '-q', '--amend', '-s', '--no-edit')
      expect(check()).toContain('All commits are signed off')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})
