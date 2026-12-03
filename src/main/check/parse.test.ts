import { describe, expect, it } from 'vitest'
import { parseLintJson, parseSyntaxOutput, projectPath } from './parse'

const root = '/work/proj'

const lintJson = JSON.stringify([
  {
    type: 'issue',
    check_name: 'fqcn[action-core]',
    url: 'https://docs.ansible.com/projects/lint/rules/fqcn/',
    severity: 'major',
    description: 'Use FQCN for builtin module actions (copy).',
    location: { path: 'playbooks/a.yml', positions: { begin: { line: 5, column: 7 } } },
  },
  {
    type: 'issue',
    check_name: 'yaml[trailing-spaces]',
    url: 'https://docs.ansible.com/projects/lint/rules/yaml/',
    severity: 'minor',
    description: 'Trailing spaces',
    location: { path: '/work/proj/roles/x/tasks/main.yml', lines: { begin: 9 } },
  },
  {
    type: 'issue',
    check_name: 'x',
    url: 'https://evil.example/rules/x/',
    severity: 'info',
    description: 'Elsewhere',
    location: { path: '../outside.yml', positions: { begin: { line: 1 } } },
  },
  {
    type: 'issue',
    check_name: 'syntax-check[specific]',
    url: 'javascript:alert(1)',
    severity: 'blocker',
    description: 'Bad',
    location: { path: 'b.yml', lines: { begin: { line: 3, column: 2 } } },
  },
])

describe('parseLintJson', () => {
  const findings = parseLintJson(`[WARNING]: noise\n${lintJson}`, [root])!

  it('reads rule, severity, message and place; absolute paths become relative to the project', () => {
    expect(findings[0]).toEqual({
      source: 'lint',
      rule: 'fqcn[action-core]',
      severity: 'error',
      message: 'Use FQCN for builtin module actions (copy).',
      path: 'playbooks/a.yml',
      line: 5,
      column: 7,
      docUrl: 'https://docs.ansible.com/projects/lint/rules/fqcn/',
    })
    expect(findings[1]).toMatchObject({
      severity: 'warning',
      path: 'roles/x/tasks/main.yml',
      line: 9,
    })
  })

  it('leaves out findings outside the project, and links that do not go to docs.ansible.com', () => {
    expect(findings.map((finding) => finding.path)).not.toContain('../outside.yml')
    const bad = findings.find((finding) => finding.rule === 'syntax-check[specific]')!
    expect(bad).toMatchObject({ severity: 'error', line: 3, column: 2 })
    expect(bad.docUrl).toBeUndefined()
  })

  it('has no findings for an empty list, and nothing for text that is no list', () => {
    expect(parseLintJson('[]', [root])).toEqual([])
    expect(parseLintJson('', [root])).toBeUndefined()
    expect(parseLintJson('{"a": 1}', [root])).toBeUndefined()
    expect(parseLintJson('[broken', [root])).toBeUndefined()
  })
})

describe('parseSyntaxOutput', () => {
  it('reads a newer Ansible: message and Origin', () => {
    const output = `[ERROR]: conflicting action statements: ansible.builtin.debug, bogus_key
Origin: /work/proj/playbooks/syntax-fehler.yml:3:7

1 - hosts: all
2   tasks:
3     - name: unknown key
        ^ column 7`
    expect(parseSyntaxOutput(output, [root], 'playbooks/x.yml')).toEqual([
      {
        source: 'syntax',
        severity: 'error',
        message: 'conflicting action statements: ansible.builtin.debug, bogus_key',
        path: 'playbooks/syntax-fehler.yml',
        line: 3,
        column: 7,
      },
    ])
  })

  it('reads a YAML parsing error', () => {
    const output = `[ERROR]: YAML parsing failed: While parsing a flow sequence did not find expected ',' or ']'.
Origin: /work/proj/playbooks/syntax2.yml:6:1

(source not shown: file truncated)`
    expect(parseSyntaxOutput(output, [root], 'p.yml')[0]).toMatchObject({
      path: 'playbooks/syntax2.yml',
      line: 6,
      column: 1,
    })
  })

  it('reads an older Ansible: ERROR! and "The error appears to be in"', () => {
    const output = `ERROR! 'bogus' is not a valid attribute for a Task

The error appears to be in '/work/proj/site.yml': line 4, column 7, but may
be elsewhere in the file depending on the exact syntax problem.`
    expect(parseSyntaxOutput(output, [root], 'p.yml')[0]).toMatchObject({
      message: "'bogus' is not a valid attribute for a Task",
      path: 'site.yml',
      line: 4,
      column: 7,
    })
  })

  it('puts an error without a place on the playbook that was checked', () => {
    expect(parseSyntaxOutput('[ERROR]: Something odd', [root], 'playbooks/x.yml')[0]).toMatchObject(
      {
        path: 'playbooks/x.yml',
        line: 1,
      },
    )
  })

  it('has no finding when there is no error, and none for a place outside the project', () => {
    expect(parseSyntaxOutput('playbook: a.yml', [root], 'a.yml')).toEqual([])
    expect(
      parseSyntaxOutput('[ERROR]: x\nOrigin: /etc/other.yml:2:1', [root], 'a.yml')[0]!.path,
    ).toBe('a.yml')
  })
})

describe('projectPath', () => {
  it.each([
    ['a/b.yml', 'a/b.yml'],
    ['./a.yml', 'a.yml'],
    ['/work/proj/a.yml', 'a.yml'],
  ])('%s → %s', (path, expected) => expect(projectPath(path, [root])).toBe(expected))
  it.each(['../a.yml', '/etc/a.yml', '/work/proj'])('%s is not in the project', (path) => {
    expect(projectPath(path, [root])).toBeUndefined()
  })
})
