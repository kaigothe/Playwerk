import { describe, expect, it } from 'vitest'
import { dedentVaultValue, parseVaultHeader } from './header'

describe('parseVaultHeader', () => {
  it.each([
    ['$ANSIBLE_VAULT;1.1;AES256\n6162', { version: '1.1', cipher: 'AES256', id: 'default' }],
    ['$ANSIBLE_VAULT;1.2;AES256;dev\n6162', { version: '1.2', cipher: 'AES256', id: 'dev' }],
    [
      '$ANSIBLE_VAULT;1.2;AES256;prod-eu\r\n6162',
      { version: '1.2', cipher: 'AES256', id: 'prod-eu' },
    ],
    ['  \n$ANSIBLE_VAULT;1.1;AES256\n', { version: '1.1', cipher: 'AES256', id: 'default' }],
    ['$ANSIBLE_VAULT;1.2;AES256;\n', { version: '1.2', cipher: 'AES256', id: 'default' }],
  ])('reads %j', (text, expected) => {
    expect(parseVaultHeader(text)).toEqual(expected)
  })

  it.each([
    '',
    'a: 1\n',
    '# $ANSIBLE_VAULT;1.1;AES256',
    '$ANSIBLE_VAULT;',
    '$ANSIBLE_VAULT;1.1',
    'not encrypted',
  ])('is undefined for %j', (text) => {
    expect(parseVaultHeader(text)).toBeUndefined()
  })
})

describe('dedentVaultValue', () => {
  it('takes the indentation off the lines of an inline value, as ansible-vault wants them', () => {
    const block = '          $ANSIBLE_VAULT;1.1;AES256\n          6162\n          6364\n'
    expect(dedentVaultValue(block)).toBe('$ANSIBLE_VAULT;1.1;AES256\n6162\n6364\n')
  })

  it('drops empty lines and handles Windows line endings', () => {
    expect(dedentVaultValue('  a\r\n\r\n  b\r\n')).toBe('a\nb\n')
  })
})
