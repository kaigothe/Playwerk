import { describe, expect, it } from 'vitest'
import { buildProjectModel } from '@shared/project-model'
import { expressionContext, projectVariables, variableCompletion } from './variables'

describe('where a variable can be written', () => {
  it('knows an open Jinja expression, a block tag and the value of when:', () => {
    expect(expressionContext('    msg: "{{ ', 13)).toBe(true)
    expect(expressionContext('    msg: "{{ web', 16)).toBe(true)
    expect(expressionContext('    msg: "{{ a }} and ', 22)).toBe(false)
    expect(expressionContext('    msg: "{{ a }} {{ b', 22)).toBe(true)
    expect(expressionContext('  {% if ad', 11)).toBe(true)
    expect(expressionContext('  when: adm', 12)).toBe(true)
    expect(expressionContext('  - when: adm', 14)).toBe(true)
    expect(expressionContext('  name: adm', 12)).toBe(false)
    expect(expressionContext('  ansible.builtin.cop', 22)).toBe(false)
  })
})

describe('the variables of the project as suggestions', () => {
  const model = buildProjectModel(
    [
      { path: 'inventory/group_vars/all.yml', text: 'admin_name: Anett\nport: 80\n' },
      { path: 'inventory/host_vars/web/vars.yml', text: 'port: 8080\n' },
      { path: 'inventory/group_vars/all/vault.yml', text: '$ANSIBLE_VAULT;1.1;AES256\n6162\n' },
    ],
    { inventorySources: ['inventory/hosts.yml'] },
  )

  it('lists each name once, with where it is defined and its value', () => {
    const variables = projectVariables(model)
    expect(variables.map((v) => v.name)).toEqual(['admin_name', 'port'])
    const port = variables.find((v) => v.name === 'port')!
    expect(port.detail).toMatch(
      /group_vars\/all\.yml:2 \(\+1\)|host_vars\/web\/vars\.yml:1 \(\+1\)/,
    )
    expect(variables.find((v) => v.name === 'admin_name')!.documentation).toContain('Anett')
  })

  it('offers them in an expression and nowhere else', () => {
    const variables = projectVariables(model)
    expect(variableCompletion('msg: "{{ ad', 13, variables).map((e) => e.label)).toEqual([
      'admin_name',
      'port',
    ])
    expect(variableCompletion('name: ad', 9, variables)).toEqual([])
  })
})
