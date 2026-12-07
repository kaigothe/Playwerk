import { describe, expect, it } from 'vitest'
import { expressionOf, parseDiff, parseMessage, parseValue } from './service'

describe('expressionOf', () => {
  it('takes an input without tags as an expression, with or without the braces around it', () => {
    expect(expressionOf('[3, 1, 2] | sort')).toBe('[3, 1, 2] | sort')
    expect(expressionOf('  {{ a | upper }}  ')).toBe('a | upper')
    expect(expressionOf('{{a}}')).toBe('a')
  })

  it('takes anything with text or tags around the braces for a template', () => {
    expect(expressionOf('Hi {{ name }}')).toBeUndefined()
    expect(expressionOf('{{ a }} and {{ b }}')).toBeUndefined()
    expect(expressionOf('{% if a %}x{% endif %}')).toBeUndefined()
    expect(expressionOf('{# comment #} {{ a }}')).toBeUndefined()
    expect(expressionOf('   ')).toBeUndefined()
    expect(expressionOf('{{ }}')).toBeUndefined()
  })
})

describe('reading the output of the generated play', () => {
  const out = (body: string) =>
    `PLAY [h] ***\n\nTASK [x] ***\nok: [h] => {\n${body}\n}\n\nPLAY RECAP ***\n`

  it('reads the message of a task, a value of any type, and no message as none', () => {
    expect(parseMessage(out('    "msg": "a\\nb"'), 'h')).toBe('a\nb')
    expect(parseValue(out('    "msg": [\n        1,\n        2\n    ]'), 'h')).toEqual({
      found: true,
      value: [1, 2],
    })
    expect(parseValue(out('    "msg": 3'), 'h')).toEqual({ found: true, value: 3 })
    expect(parseValue('ok: [h] => {}', 'h')).toEqual({ found: true, value: null })
    expect(parseValue('nothing', 'h')).toEqual({ found: false })
    expect(parseMessage(out('    "msg": 3'), 'h')).toBeUndefined()
  })

  it('reads the difference between the header of the task and its result, and says whether it changed', () => {
    const output =
      'PLAY [h] ***\n\nTASK [diff] ***\n--- before: /etc/a\n+++ after: /tmp/x/t.j2\n@@ -1 +1 @@\n-old\n+new\n\nchanged: [h]\n'
    expect(parseDiff(output, 'templates/t.j2')).toEqual({
      diff: '--- before: /etc/a\n+++ after: templates/t.j2 (rendered)\n@@ -1 +1 @@\n-old\n+new',
      changed: true,
    })
    expect(parseDiff('TASK [diff] ***\nok: [h]\n', 't.j2')).toEqual({ diff: '', changed: false })
    expect(parseDiff('no task here', 't.j2')).toBeUndefined()
  })
})
