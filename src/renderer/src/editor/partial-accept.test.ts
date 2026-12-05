import { describe, expect, it } from 'vitest'
import { nextPart } from './partial-accept'

describe('the part of a module name that Tab takes', () => {
  it('goes to the next dot', () => {
    expect(nextPart('ans', 'ansible.builtin.apt')).toBe('ansible.')
    expect(nextPart('ansible.', 'ansible.builtin.apt')).toBe('ansible.builtin.')
    expect(nextPart('ansible.builtin.a', 'ansible.builtin.apt')).toBeUndefined()
    expect(nextPart('', 'ansible.builtin.apt')).toBe('ansible.')
  })

  it('ignores case, and leaves a name that does not start with the typed text to the default', () => {
    expect(nextPart('ANS', 'ansible.builtin.apt')).toBe('ansible.')
    expect(nextPart('apt', 'ansible.builtin.apt')).toBeUndefined()
    expect(nextPart('copy', 'copy')).toBeUndefined()
  })
})
