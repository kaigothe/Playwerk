import { describe, expect, it } from 'vitest'
import { findErrorLine, templateMessage } from './template-error'
import { isTemplatePath, roleOfTemplate } from './template'

const template = `# {{ ansible_managed }}
server {
    listen {{ http_port }};
    name {{ missing.value }};
{% if tls %}
    ssl on;
{% for x in y %}
    item {{ x | nosuchfilter }};
{% endfor %}
}
`

describe('findErrorLine', () => {
  it('finds the line of an undefined variable, also for a part of a name', () => {
    expect(findErrorLine(template, "'http_port' is undefined")).toBe(3)
    expect(findErrorLine(template, "'missing' is undefined")).toBe(4)
    expect(findErrorLine(template, "'dict object' has no attribute 'x'")).toBeUndefined()
  })

  it('does not take a name that only appears outside of Jinja, or as part of another name', () => {
    expect(
      findErrorLine('server_name\n{{ server_name_x }}\n{{ name }}', "'name' is undefined"),
    ).toBe(3)
  })

  it('finds a filter or test that does not exist', () => {
    expect(
      findErrorLine(template, "Syntax error in template: No filter named 'nosuchfilter'."),
    ).toBe(8)
    expect(findErrorLine('{{ a is nosuchtest }}', "No test named 'nosuchtest'.")).toBe(1)
  })

  it('finds the block that is not closed, the innermost first', () => {
    const message =
      "Unexpected end of template. Jinja was looking for the following tags: 'endif'. The innermost block that needs to be closed is 'if'."
    // The for loop is closed again; the if on line 5 is not.
    expect(findErrorLine(template, message)).toBe(5)
    expect(
      findErrorLine(
        '{% if a %}\n{% if b %}\nx\n{% endif %}\n',
        "Unexpected end of template. The innermost block that needs to be closed is 'if'.",
      ),
    ).toBe(1)
    // A set with = has no end; blocks that are closed do not count.
    expect(
      findErrorLine(
        '{% set a = 1 %}\n{% for x in y %}\n{% endfor %}\n{% if z %}\n',
        "Unexpected end of template. The innermost block that needs to be closed is 'if'.",
      ),
    ).toBe(4)
  })

  it('takes a line the message names, and a line with a {{ that is not closed', () => {
    expect(findErrorLine('a\nb', 'Syntax error (line 2)')).toBe(2)
    expect(
      findErrorLine(
        'ok {{ 1 }}\nbad {{ 1 +\n',
        "Syntax error in template: unexpected 'end of print statement'",
      ),
    ).toBe(2)
  })

  it('says nothing when it cannot tell', () => {
    expect(findErrorLine(template, 'something else went wrong')).toBeUndefined()
    expect(findErrorLine('plain text', "'x' is undefined")).toBeUndefined()
  })
})

describe('templateMessage', () => {
  it('takes the message out of the long error text of a failed task', () => {
    const output = `TASK [render] ****\n[ERROR]: Task failed: Finalization of task args for 'ansible.builtin.debug' failed: Error while resolving value for 'msg': 'http_port' is undefined\n\nTask failed.\nOrigin: x`
    expect(templateMessage(output)).toBe("'http_port' is undefined")
  })

  it('takes a fatal line with JSON, and an error without the usual start', () => {
    expect(
      templateMessage('fatal: [web01]: FAILED! => {"msg": "AnsibleUndefinedVariable: x"}'),
    ).toBe('AnsibleUndefinedVariable: x')
    expect(templateMessage('[ERROR]: the playbook could not be read')).toBe(
      'the playbook could not be read',
    )
    expect(templateMessage('all fine')).toBeUndefined()
  })
})

describe('template paths', () => {
  it('knows a template by its name or by its folder', () => {
    expect(isTemplatePath('roles/web/templates/site.conf.j2')).toBe(true)
    expect(isTemplatePath('site.j2')).toBe(true)
    expect(isTemplatePath('templates/nginx.conf')).toBe(true)
    expect(isTemplatePath('roles/web/tasks/main.yml')).toBe(false)
  })

  it('finds the role of a template', () => {
    expect(roleOfTemplate('roles/web/templates/site.conf.j2')).toBe('roles/web')
    expect(roleOfTemplate('collections/x/roles/db/templates/a/b.j2')).toBe('collections/x/roles/db')
    expect(roleOfTemplate('templates/site.j2')).toBeUndefined()
  })
})
