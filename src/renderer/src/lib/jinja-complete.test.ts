import { describe, expect, it } from 'vitest'
import { applyCompletion, completionContext, matchNames } from './jinja-complete'

const at = (text: string) => completionContext(text, text.length)

describe('completionContext', () => {
  it('offers filters after a pipe, with what is typed of the name', () => {
    expect(at('[3, 1] | so')).toEqual({ kind: 'filter', prefix: 'so', start: 9 })
    expect(at('a |')).toEqual({ kind: 'filter', prefix: '', start: 3 })
    expect(at('{{ a|up')).toEqual({ kind: 'filter', prefix: 'up', start: 5 })
    expect(at("'x' | ansible.builtin.b6")).toEqual({
      kind: 'filter',
      prefix: 'ansible.builtin.b6',
      start: 6,
    })
  })

  it('offers tests after is and is not', () => {
    expect(at('a is def')).toEqual({ kind: 'test', prefix: 'def', start: 5 })
    expect(at('a is not ')).toEqual({ kind: 'test', prefix: '', start: 9 })
  })

  it('offers variables for a name being typed, and nothing where no name begins', () => {
    expect(at('inv')).toEqual({ kind: 'variable', prefix: 'inv', start: 0 })
    expect(at('{{ hostvars[inventory_host')).toEqual({
      kind: 'variable',
      prefix: 'inventory_host',
      start: 12,
    })
    expect(at('a + ')).toBeUndefined()
    expect(at('a || b')).toEqual({ kind: 'variable', prefix: 'b', start: 5 })
    expect(at('')).toBeUndefined()
  })

  it('works at a caret in the middle of the text', () => {
    expect(completionContext('x | up | lower', 6)).toEqual({
      kind: 'filter',
      prefix: 'up',
      start: 4,
    })
  })
})

describe('applyCompletion and matchNames', () => {
  it('puts the name in the place of what was typed, and the caret after it', () => {
    const context = at('[3, 1] | so')!
    expect(applyCompletion('[3, 1] | so', 11, context, 'sort')).toEqual({
      text: '[3, 1] | sort',
      caret: 13,
    })
    const middle = completionContext('x | up | lower', 6)!
    expect(applyCompletion('x | up | lower', 6, middle, 'upper')).toEqual({
      text: 'x | upper | lower',
      caret: 9,
    })
  })

  it('matches by the beginning, case ignored, shortest first, without doubles and without the exact word', () => {
    const names = [
      'ansible_host',
      'ansible_user',
      'Ansible_x',
      'inventory_hostname',
      'ansible_host',
      'ansible',
    ]
    expect(matchNames(names, 'ans')).toEqual([
      'ansible',
      'Ansible_x',
      'ansible_host',
      'ansible_user',
    ])
    expect(matchNames(names, 'ansible_host')).toEqual([])
    expect(matchNames(names, 'ans', 2)).toHaveLength(2)
    expect(matchNames(names, 'zzz')).toEqual([])
  })
})
