import { describe, expect, it } from 'vitest'
import {
  compareSides,
  countRows,
  filterRows,
  flatten,
  HIDDEN_TEXT,
  sidesOfValues,
  sidesOfVariables,
} from './compare'
import type { ResolvedVariable } from './project-model/precedence'

const variable = (
  name: string,
  value: string,
  path = 'inventory/group_vars/all.yml',
  line = 1,
  certainty = 'certain',
): ResolvedVariable =>
  ({
    name,
    winner: {
      name,
      value,
      isExpression: false,
      path,
      line,
      source: 'inventory_group_vars_all',
      scope: 'group',
      certainty,
    },
    overridden: [],
    reasons: [],
    uncertain: false,
    dependsOn: [],
  }) as unknown as ResolvedVariable

describe('flatten', () => {
  it('turns nested mappings into paths, and takes a list or a scalar as one value', () => {
    expect(
      flatten({ os: { name: 'Debian', version: { major: 12 } }, ports: [80, 443], on: true }),
    ).toEqual({
      'os.name': 'Debian',
      'os.version.major': '12',
      ports: '[80,443]',
      on: 'true',
    })
    expect(flatten({})).toEqual({})
    expect(flatten({ empty: {} })).toEqual({ empty: '{}' })
  })

  it('hides what nobody may read', () => {
    expect(flatten({ password: { __playwerk_hidden: true }, token: '$REDACTED$' })).toEqual({
      password: HIDDEN_TEXT,
      token: HIDDEN_TEXT,
    })
  })

  it('stops at a depth, and cuts a long value', () => {
    const deep = { a: { b: { c: { d: { e: { f: { g: { h: 1 } } } } } } } }
    expect(Object.keys(flatten(deep))).toEqual(['a.b.c.d.e.f'])
    expect(flatten({ long: ['x'.repeat(500)] })['long']!.endsWith('…')).toBe(true)
  })
})

describe('compareSides', () => {
  const left = new Map([
    ['same', { text: '1' }],
    ['changed', { text: 'dev', origin: 'a.yml:3' }],
    ['left_only', { text: 'x' }],
    ['secret', { text: HIDDEN_TEXT }],
  ])
  const right = new Map([
    ['same', { text: '1' }],
    ['changed', { text: 'prod', origin: 'b.yml:9' }],
    ['right_only', { text: 'y' }],
    ['secret', { text: HIDDEN_TEXT }],
  ])
  const rows = compareSides('variables', left, right)
  const row = (key: string) => rows.find((r) => r.key === key)!

  it('says for each name whether it is the same, different, or on one side only, in order of the names', () => {
    expect(rows.map((r) => `${r.key}:${r.status}`)).toEqual([
      'changed:different',
      'left_only:only-left',
      'right_only:only-right',
      'same:same',
      'secret:same',
    ])
  })

  it('keeps both values and where each is defined', () => {
    expect(row('changed')).toMatchObject({
      left: 'dev',
      right: 'prod',
      leftOrigin: 'a.yml:3',
      rightOrigin: 'b.yml:9',
    })
    expect(row('left_only').right).toBeUndefined()
  })

  it('takes two hidden values as equal (their texts differ by chance), and marks them', () => {
    expect(row('secret')).toMatchObject({ status: 'same', hidden: true })
    const mixed = compareSides(
      'live',
      new Map([['k', { text: HIDDEN_TEXT }]]),
      new Map([['k', { text: 'clear' }]]),
    )
    expect(mixed[0]).toMatchObject({ status: 'different', hidden: true })
  })
})

describe('sides of variables and of values', () => {
  it('takes the winning definition of a variable with its place, and an encrypted one hidden', () => {
    const sides = sidesOfVariables([
      variable('http_port', '8080', 'inventory/host_vars/web.yml', 4),
      variable('db_password', '', 'x.yml', 2, 'encrypted'),
    ])
    expect(sides.get('http_port')).toEqual({
      text: '8080',
      origin: 'inventory/host_vars/web.yml:4',
    })
    expect(sides.get('db_password')?.text).toBe(HIDDEN_TEXT)
  })

  it('flattens what Ansible reports', () => {
    expect([...sidesOfValues({ ansible_facts: { os_family: 'Debian' }, a: 1 }).keys()]).toEqual([
      'ansible_facts.os_family',
      'a',
    ])
  })
})

describe('filterRows and countRows', () => {
  const rows = compareSides(
    'variables',
    new Map([
      ['http_port', { text: '80' }],
      ['app_env', { text: 'dev' }],
      ['same', { text: 'x' }],
    ]),
    new Map([
      ['http_port', { text: '443' }],
      ['same', { text: 'x' }],
    ]),
  ).concat(
    compareSides(
      'facts',
      new Map([['os.name', { text: 'Debian' }]]),
      new Map([['os.name', { text: 'Rocky' }]]),
    ),
  )

  it('shows only the differences when asked, by category, and by a word in the name or a value', () => {
    expect(
      filterRows(rows, { onlyDifferences: true, category: '', search: '' }).map((r) => r.key),
    ).toEqual(['app_env', 'http_port', 'os.name'])
    expect(
      filterRows(rows, { onlyDifferences: false, category: 'facts', search: '' }),
    ).toHaveLength(1)
    expect(
      filterRows(rows, { onlyDifferences: false, category: '', search: 'ROCKY' }).map((r) => r.key),
    ).toEqual(['os.name'])
    expect(filterRows(rows, { onlyDifferences: false, category: '', search: 'port' })).toHaveLength(
      1,
    )
  })

  it('counts the rows by status', () => {
    expect(countRows(rows)).toEqual({ same: 1, different: 2, 'only-left': 1, 'only-right': 0 })
  })
})
