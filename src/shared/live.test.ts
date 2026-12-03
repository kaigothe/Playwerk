import { describe, expect, it } from 'vitest'
import { compareValue, isMagicVariable, isVaulted } from './live'

describe('compareValue', () => {
  it('compares plain values by what the file means, not how it is written', () => {
    expect(compareValue('443', false, false, 443)).toBe('same')
    expect(compareValue('"443"', false, false, '443')).toBe('same')
    expect(compareValue('true', false, false, true)).toBe('same')
    expect(compareValue('[a, b]', false, false, ['a', 'b'])).toBe('same')
    expect(compareValue('443', false, false, 8080)).toBe('different')
    expect(compareValue('web', false, false, 'db')).toBe('different')
  })

  it('does not compare an expression with its value', () => {
    expect(compareValue('"{{ a }}"', true, false, 'x')).toBe('expression')
  })

  it('takes an encrypted value for the same when Ansible reports a vault value', () => {
    expect(compareValue('', false, true, { __ansible_vault: 'x' })).toBe('same')
    expect(compareValue('', false, true, 'clear')).toBe('different')
  })
})

describe('helpers', () => {
  it('recognises vault values and magic variables', () => {
    expect(isVaulted({ __ansible_vault: 'x' })).toBe(true)
    expect(isVaulted('x')).toBe(false)
    expect(isVaulted(null)).toBe(false)
    expect(isMagicVariable('ansible_play_hosts')).toBe(true)
    expect(isMagicVariable('inventory_hostname')).toBe(true)
    expect(isMagicVariable('db_password')).toBe(false)
  })
})
