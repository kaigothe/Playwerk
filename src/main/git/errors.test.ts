import { describe, expect, it } from 'vitest'
import { classifyGitError, parseProgress, redactCredentials, stripCredentials } from './errors'

describe('classifyGitError', () => {
  const cases: Array<[string, string]> = [
    [
      'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
      'no-auth',
    ],
    [
      "remote: Invalid username or password.\nfatal: Authentication failed for 'https://github.com/a/b.git/'",
      'no-auth',
    ],
    [
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      'no-auth',
    ],
    ['Host key verification failed.', 'no-auth'],
    ["fatal: unable to access 'https://x/': Could not resolve host: x", 'unreachable'],
    ['ssh: connect to host h port 22: Connection refused', 'unreachable'],
    ["fatal: '/nowhere' does not appear to be a git repository", 'unreachable'],
    [
      ' ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs',
      'rejected',
    ],
    ["fatal: Unable to create '/r/.git/index.lock': File exists.", 'locked'],
    ['*** Please tell me who you are.\nRun\n  git config --global user.email', 'no-identity'],
    ['fatal: unable to auto-detect email address (got "a@b.(none)")', 'no-identity'],
    [
      'error: failed to push some refs\nremote: error: hook declined to update refs/heads/main',
      'rejected',
    ],
    ['pre-commit hook failed', 'hook'],
    ['something odd', 'unknown'],
  ]
  it.each(cases)('maps %j to %s', (text, code) => {
    expect(classifyGitError(text)).toBe(code)
  })
})

describe('credentials', () => {
  it('are removed from URLs and texts', () => {
    expect(stripCredentials('https://user:ghp_tok3n@github.com/a/b.git')).toBe(
      'https://github.com/a/b.git',
    )
    expect(redactCredentials("fatal: unable to access 'https://u:secret@host/x.git/': 403")).toBe(
      "fatal: unable to access 'https://host/x.git/': 403",
    )
    expect(redactCredentials('ssh://git@host/a.git and git@github.com:a/b.git')).toBe(
      'ssh://host/a.git and git@github.com:a/b.git',
    )
  })
})

describe('parseProgress', () => {
  it('reads phase and percent', () => {
    expect(parseProgress('Receiving objects:  45% (9/20), 1.2 MiB | 2 MiB/s')).toEqual({
      phase: 'Receiving objects',
      percent: 45,
    })
    expect(parseProgress('remote: Counting objects: 100% (5/5), done.')).toEqual({
      phase: 'Counting objects',
      percent: 100,
    })
    expect(parseProgress('remote: Enumerating objects: 5, done.')).toEqual({
      phase: 'Enumerating objects',
    })
    expect(parseProgress('')).toBeUndefined()
  })
})
