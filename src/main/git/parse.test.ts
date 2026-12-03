import { describe, expect, it } from 'vitest'
import { stateForPath } from '@shared/git-state'
import { parseGitStatus } from './parse'

/** `|` stands for the NUL that `-z` puts between entries. */
const z = (text: string) => text.replaceAll('|', '\0')

const oid = '642a255a9f9f90b4b941ee11bfb3cdbfdf16d251'
const blob = 'f2ad6c76f0115a6ba5b00456a849810e7ec0af20'
const ordinary = (xy: string, path: string) =>
  `1 ${xy} N... 100644 100644 100644 ${blob} ${blob} ${path}`

/** Output of a real `git status --porcelain=v2 -z --branch --ignored`, as captured. */
const real = z(
  [
    `# branch.oid ${oid}`,
    '# branch.head main',
    ordinary('.M', 'a.txt'),
    '1 A. N... 000000 100644 100644 0000000000000000000000000000000000000000 3e757656cf36eca53338e520d134963a44f793f8 added.txt',
    '1 D. N... 100644 000000 000000 61780798228d17af2d34fce4cfbdf35556832472 0000000000000000000000000000000000000000 b.txt',
    `2 R. N... 100644 100644 100644 ${blob} ${blob} R100 sub/renamed.txt`,
    'sub/c.txt',
    '? newdir/',
    '? sub/inner/',
    '? untracked.txt',
    '! ignored.log',
    '',
  ].join('|'),
)

describe('parseGitStatus', () => {
  it('reads the states of a real status output', () => {
    const status = parseGitStatus(real)
    expect(status.isRepo).toBe(true)
    expect(status.branch).toBe('main')
    expect(status.files).toEqual({
      'a.txt': 'modified',
      'added.txt': 'added',
      'b.txt': 'deleted',
      'sub/renamed.txt': 'renamed',
      'newdir/': 'untracked',
      'sub/inner/': 'untracked',
      'untracked.txt': 'untracked',
      'ignored.log': 'ignored',
    })
  })

  it('does not take the original name of a rename for a file of its own', () => {
    expect(parseGitStatus(real).files).not.toHaveProperty('sub/c.txt')
  })

  it('lists every folder that has something changed below it, but not for ignored files', () => {
    const status = parseGitStatus(real)
    expect(status.dirtyDirs).toEqual(
      ['', 'newdir', 'sub', 'sub/inner']
        .filter((d) => (d !== 'newdir' && d !== 'sub/inner') || true)
        .sort(),
    )
    expect(status.dirtyDirs).toContain('sub')
    const onlyIgnored = parseGitStatus(z(`# branch.head main|! build/|! x.log|`))
    expect(onlyIgnored.dirtyDirs).toEqual([])
  })

  it.each([
    ['M.', 'modified'],
    ['.M', 'modified'],
    ['MM', 'modified'],
    ['A.', 'added'],
    ['AM', 'added'],
    ['D.', 'deleted'],
    ['.D', 'deleted'],
    ['T.', 'modified'],
  ])('maps %s to %s', (xy, expected) => {
    expect(parseGitStatus(z(`${ordinary(xy, 'f.yml')}|`)).files['f.yml']).toBe(expected)
  })

  it('keeps names with spaces and other odd characters whole', () => {
    const status = parseGitStatus(
      z(`${ordinary('.M', 'dir with space/my file (1).yml')}|? ünïcode ß.txt|`),
    )
    expect(status.files).toEqual({
      'dir with space/my file (1).yml': 'modified',
      'ünïcode ß.txt': 'untracked',
    })
  })

  it('reports an unresolved merge as conflicted', () => {
    const line = `u UU N... 100644 100644 100644 100644 ${blob} ${blob} ${blob} conflict.yml`
    expect(parseGitStatus(z(`${line}|`)).files).toEqual({ 'conflict.yml': 'conflicted' })
  })

  describe('branch', () => {
    it('reads upstream, ahead and behind', () => {
      const status = parseGitStatus(
        z(
          `# branch.oid ${oid}|# branch.head feature/x|# branch.upstream origin/feature/x|# branch.ab +2 -5|`,
        ),
      )
      expect(status).toMatchObject({
        branch: 'feature/x',
        upstream: 'origin/feature/x',
        ahead: 2,
        behind: 5,
      })
    })

    it('has no ahead/behind without an upstream', () => {
      const status = parseGitStatus(z(`# branch.oid ${oid}|# branch.head main|`))
      expect(status.ahead).toBeUndefined()
      expect(status.upstream).toBeUndefined()
    })

    it('names a detached HEAD by its short commit id', () => {
      const status = parseGitStatus(z(`# branch.oid ${oid}|# branch.head (detached)|`))
      expect(status).toMatchObject({ detached: true, branch: '642a255' })
    })

    it('has a branch name even before the first commit', () => {
      expect(parseGitStatus(z('# branch.oid (initial)|# branch.head main|? a.txt|'))).toMatchObject(
        { branch: 'main', files: { 'a.txt': 'untracked' } },
      )
    })
  })

  describe('a project inside a larger repository', () => {
    it('makes paths relative to the project and drops what is outside', () => {
      const status = parseGitStatus(
        z(
          `${ordinary('.M', 'infra/ansible/site.yml')}|${ordinary('.M', 'app/main.py')}|? infra/ansible/new/|? infra/readme.md|`,
        ),
        'infra/ansible/',
      )
      expect(status.files).toEqual({ 'site.yml': 'modified', 'new/': 'untracked' })
      expect(status.dirtyDirs).toEqual(['', 'new'])
    })
  })

  it('copes with empty output', () => {
    expect(parseGitStatus('')).toEqual({ isRepo: true, files: {}, dirtyDirs: [] })
  })
})

describe('stateForPath', () => {
  const files = {
    'a.yml': 'modified',
    'newdir/': 'untracked',
    'build/': 'ignored',
  } as const

  it('finds the state of a file itself', () => {
    expect(stateForPath(files, 'a.yml')).toBe('modified')
  })

  it('inherits from an untracked or ignored folder above', () => {
    expect(stateForPath(files, 'newdir/x.txt')).toBe('untracked')
    expect(stateForPath(files, 'newdir/deep/y.txt')).toBe('untracked')
    expect(stateForPath(files, 'build/out/z.o')).toBe('ignored')
  })

  it('finds the folder itself by its path without the slash', () => {
    expect(stateForPath(files, 'newdir')).toBe('untracked')
  })

  it('is undefined for a clean file', () => {
    expect(stateForPath(files, 'clean.yml')).toBeUndefined()
    expect(stateForPath(files, 'other/clean.yml')).toBeUndefined()
  })
})
