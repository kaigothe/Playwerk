import { describe, expect, it } from 'vitest'
import { findInlineVaultValues } from './vault-values'

const block = ['$ANSIBLE_VAULT;1.1;AES256', '6162', '6364']

describe('findInlineVaultValues', () => {
  it('finds a value with its lines, without the indentation', () => {
    const text = [
      'vars:',
      '  db_password: !vault |',
      ...block.map((l) => `    ${l}`),
      '  other: 1',
    ].join('\n')
    expect(findInlineVaultValues(text)).toEqual([
      { line: 2, ciphertext: block.join('\n') + '\n', name: 'db_password' },
    ])
  })

  it('finds several, also in a list and with a labelled header', () => {
    const labelled = '$ANSIBLE_VAULT;1.2;AES256;prod'
    const text = [
      'a: !vault |',
      `  ${labelled}`,
      '  11',
      'list:',
      '  - !vault |',
      `      ${block[0]}`,
      '      22',
    ].join('\n')
    const found = findInlineVaultValues(text)
    expect(found.map((value) => value.line)).toEqual([1, 5])
    expect(found[0]!.ciphertext).toContain(labelled)
    expect(found.map((value) => value.name)).toEqual(['a', undefined])
  })

  it('ignores a tag without encrypted text, and other block scalars', () => {
    expect(findInlineVaultValues('a: !vault |\nb: 1\n')).toEqual([])
    expect(findInlineVaultValues('a: |\n  $ANSIBLE_VAULT;1.1;AES256\n  11\n')).toEqual([])
    expect(findInlineVaultValues('a: !vault |\n  not encrypted\n')).toEqual([])
  })
})
