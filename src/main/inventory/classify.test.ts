import { describe, expect, it } from 'vitest'
import { classifyFailure, tidyMessage } from './classify'

/** Messages as Ansible prints them (some recorded from real runs, some from its documentation and common SSH output). */
const cases: Array<[string, 'failed' | 'unreachable', string]> = [
  [
    'Task failed: Failed to connect to the host via ssh: ssh: connect to host 127.0.0.1 port 1: Connection refused',
    'unreachable',
    'refused',
  ],
  [
    'Failed to connect to the host via ssh: ssh: Could not resolve hostname does-not-exist.invalid: nodename nor servname provided, or not known',
    'unreachable',
    'dns',
  ],
  [
    'Failed to connect to the host via ssh: ssh: Could not resolve hostname x: Name or service not known',
    'unreachable',
    'dns',
  ],
  [
    'Failed to connect to the host via ssh: ssh: connect to host 10.0.0.5 port 22: Connection timed out',
    'unreachable',
    'timeout',
  ],
  [
    'Failed to connect to the host via ssh: ssh: connect to host 10.0.0.5 port 22: No route to host',
    'unreachable',
    'timeout',
  ],
  [
    'Failed to connect to the host via ssh: deploy@10.0.0.5: Permission denied (publickey,password).',
    'unreachable',
    'auth',
  ],
  ['Invalid/incorrect password: Permission denied, please try again.', 'unreachable', 'auth'],
  [
    'Failed to connect to the host via ssh: Host key verification failed.',
    'unreachable',
    'host-key-unknown',
  ],
  [
    'Failed to connect to the host via ssh: @@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nHost key verification failed.',
    'unreachable',
    'host-key-changed',
  ],
  ["The module interpreter '/nonexistent/python' was not found.", 'failed', 'no-python'],
  ['/bin/sh: 1: /usr/bin/python3: not found', 'failed', 'no-python'],
  [
    'MODULE FAILURE\nSee stdout/stderr for the exact error\n/bin/sh: python3: command not found',
    'failed',
    'no-python',
  ],
  ['Missing sudo password', 'failed', 'become'],
  ['Incorrect sudo password', 'failed', 'become'],
  ['sudo: a password is required', 'failed', 'become'],
  ['Timeout (12s) waiting for privilege escalation prompt: ', 'failed', 'become'],
  ['Something nobody has seen before', 'unreachable', 'unreachable'],
  ['Something nobody has seen before', 'failed', 'unknown'],
]

describe('classifyFailure', () => {
  it.each(cases)('%s (%s) → %s', (message, status, expected) => {
    expect(classifyFailure(status, message)).toBe(expected)
  })

  it('takes a changed host key for a changed one, not just an unknown one', () => {
    expect(
      classifyFailure(
        'unreachable',
        'REMOTE HOST IDENTIFICATION HAS CHANGED\nHost key verification failed.',
      ),
    ).toBe('host-key-changed')
  })
})

describe('tidyMessage', () => {
  it('drops the "Task failed" noise and cuts a very long message', () => {
    expect(tidyMessage('Task failed: Connection refused')).toBe('Connection refused')
    expect(tidyMessage('x'.repeat(5000))).toHaveLength(2000)
  })
})
