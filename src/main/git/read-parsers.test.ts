import { describe, expect, it } from 'vitest'
import { parseChanges } from './changes'
import { parseDiff } from './diff'
import { parseBranches, parseLog, parseNameStatus, parseRemotes, parseStashes } from './history'
import { stripCredentials } from './errors'

describe('parseChanges', () => {
  it('reads kinds, staged and unstaged, renames and conflicts', () => {
    const out = [
      '# branch.oid abc',
      '1 .M N... 100644 100644 100644 h h a b.yml',
      '1 A. N... 000000 100644 100644 h h new.yml',
      '1 .D N... 100644 100644 000000 h h gone.yml',
      '2 R. N... 100644 100644 100644 h h R100 neu name.yml',
      'alt name.yml',
      'u UU N... 100644 100644 100644 100644 h h h konflikt.yml',
      '? Größe/ü.yml',
      '',
    ].join('\0')
    expect(parseChanges(out)).toEqual([
      { path: 'a b.yml', kind: 'modified', staged: false, unstaged: true },
      { path: 'gone.yml', kind: 'deleted', staged: false, unstaged: true },
      { path: 'Größe/ü.yml', kind: 'untracked', staged: false, unstaged: true },
      { path: 'konflikt.yml', kind: 'conflicted', staged: false, unstaged: true },
      {
        path: 'neu name.yml',
        kind: 'renamed',
        oldPath: 'alt name.yml',
        staged: true,
        unstaged: false,
      },
      { path: 'new.yml', kind: 'added', staged: true, unstaged: false },
    ])
  })

  it('drops entries outside the project and makes paths relative', () => {
    const out = ['1 .M N... 1 1 1 h h infra/a.yml', '1 .M N... 1 1 1 h h other/b.yml', ''].join(
      '\0',
    )
    expect(parseChanges(out, 'infra/')).toEqual([
      { path: 'a.yml', kind: 'modified', staged: false, unstaged: true },
    ])
  })
})

describe('parseDiff', () => {
  it('numbers lines, reads hunks and the missing newline', () => {
    const text = [
      'diff --git a/x b/x',
      'index 1..2 100644',
      '--- a/x',
      '+++ b/x',
      '@@ -1,3 +1,3 @@ heading',
      ' one',
      '-two',
      '+zwei',
      ' three',
      '\\ No newline at end of file',
      '@@ -10 +10 @@',
      '-ten',
      '+zehn',
      '',
    ].join('\n')
    const diff = parseDiff(text)
    expect(diff.status).toBe('text')
    if (diff.status !== 'text') return
    expect(diff.additions).toBe(2)
    expect(diff.deletions).toBe(2)
    expect(diff.hunks).toHaveLength(2)
    expect(diff.hunks[0]!.lines).toEqual([
      { type: 'context', oldNo: 1, newNo: 1, text: 'one' },
      { type: 'del', oldNo: 2, text: 'two' },
      { type: 'add', newNo: 2, text: 'zwei' },
      { type: 'context', oldNo: 3, newNo: 3, text: 'three', noNewline: true },
    ])
    expect(diff.hunks[1]).toMatchObject({ oldStart: 10, oldLines: 1, newStart: 10, newLines: 1 })
  })

  it('knows binary files, mode changes, empty output and the limits', () => {
    expect(parseDiff('diff --git a/i b/i\nBinary files a/i and b/i differ\n')).toEqual({
      status: 'binary',
    })
    expect(parseDiff('')).toEqual({ status: 'empty' })
    expect(parseDiff('diff --git a/s b/s\nold mode 100644\nnew mode 100755\n')).toEqual({
      status: 'text',
      hunks: [],
      additions: 0,
      deletions: 0,
      mode: { from: '100644', to: '100755' },
    })
    const many = '@@ -1,6000 +1,6000 @@\n' + ' x\n'.repeat(6000)
    expect(parseDiff(many)).toEqual({ status: 'too-large' })
    expect(parseDiff('x'.repeat(1024 * 1024 + 1))).toEqual({ status: 'too-large' })
  })
})

describe('history parsers', () => {
  it('parses the log with refs, parents and bodies', () => {
    const record = (sha: string, parents: string, refs: string, subject: string, body: string) =>
      [sha, parents, 'Ä Ü', 'a@example.com', '2026-01-01T10:00:00+01:00', refs, subject, body].join(
        '\0',
      ) + '\x1e'
    const out =
      record('a'.repeat(40), 'b'.repeat(40), 'HEAD -> main, tag: v1', 'Fix ü', 'Why\n\nmore') +
      '\n' +
      record('b'.repeat(40), '', '', 'Start', '')
    const commits = parseLog(out, new Set(['a'.repeat(40)]))
    expect(commits).toHaveLength(2)
    expect(commits[0]).toMatchObject({
      author: 'Ä Ü',
      subject: 'Fix ü',
      body: 'Why\n\nmore',
      refs: ['main', 'tag: v1'],
      parents: ['b'.repeat(40)],
      unpushed: true,
    })
    expect(commits[1]).toMatchObject({ parents: [], refs: [], unpushed: false })
  })

  it('parses name-status with renames', () => {
    const out = ['M', 'a b.yml', 'R100', 'old.yml', 'new.yml', 'D', 'x.yml', ''].join('\0')
    expect(parseNameStatus(out)).toEqual([
      { path: 'a b.yml', kind: 'modified' },
      { path: 'new.yml', kind: 'renamed', oldPath: 'old.yml' },
      { path: 'x.yml', kind: 'deleted' },
    ])
  })

  it('parses branches with tracking', () => {
    const line = (ref: string, head: string, up: string, track: string) =>
      [ref, 'sha', head, up, track, '2026-01-01T00:00:00+00:00'].join('\0')
    const out = [
      line('refs/heads/main', '*', 'origin/main', 'ahead 2, behind 1'),
      line('refs/heads/lokal', ' ', '', ''),
      line('refs/heads/weg', ' ', 'origin/weg', 'gone'),
      line('refs/remotes/origin/HEAD', ' ', '', ''),
      line('refs/remotes/origin/main', ' ', '', ''),
    ].join('\n')
    const branches = parseBranches(out)
    expect(branches.map((b) => b.name)).toEqual(['main', 'lokal', 'weg', 'origin/main'])
    expect(branches[0]).toMatchObject({
      current: true,
      ahead: 2,
      behind: 1,
      upstream: 'origin/main',
    })
    expect(branches[1]!.upstream).toBeUndefined()
    expect(branches[2]).toMatchObject({ gone: true })
    expect(branches[3]!.remote).toBe(true)
  })

  it('removes credentials from remote URLs', () => {
    expect(stripCredentials('https://user:tok3n@github.com/a/b.git')).toBe(
      'https://github.com/a/b.git',
    )
    expect(stripCredentials('ssh://git@host/a.git')).toBe('ssh://host/a.git')
    expect(stripCredentials('git@github.com:a/b.git')).toBe('git@github.com:a/b.git')
    expect(
      parseRemotes('origin\thttps://u:p@h/x.git (fetch)\norigin\thttps://u:p@h/x.git (push)\n'),
    ).toEqual([{ name: 'origin', fetchUrl: 'https://h/x.git', pushUrl: 'https://h/x.git' }])
  })

  it('parses stashes', () => {
    expect(
      parseStashes('stash@{0}\x00On main: playwerk:main\x002026-01-01T00:00:00+00:00\n'),
    ).toEqual([
      { ref: 'stash@{0}', message: 'On main: playwerk:main', date: '2026-01-01T00:00:00+00:00' },
    ])
  })
})
