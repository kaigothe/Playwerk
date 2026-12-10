import { describe, expect, it } from 'vitest'
import { templateCandidates, templateVariables } from './template-variables'

describe('templateVariables', () => {
  it('lists the variables once, in order, without filters, attributes and loop variables', () => {
    const text = `server {
  server_name {{ server_name | default("x") }};
  listen {{ nginx_port }};
{% for site in sites %}
  location {{ site.path }} { root {{ site_root }}; }
{% endfor %}
{% if nginx_tls is defined and nginx_tls %}
  ssl on; # {{ nginx_port }}
{% endif %}
{% set local_thing = 1 %}
{{ local_thing }}
}`
    expect(templateVariables(text)).toEqual([
      'server_name',
      'nginx_port',
      'sites',
      'site_root',
      'nginx_tls',
    ])
  })

  it('finds nothing in a file without Jinja', () => {
    expect(templateVariables('plain text\nno variables\n')).toEqual([])
  })
})

describe('templateCandidates', () => {
  it('names the places a template can be, and refuses odd names', () => {
    expect(templateCandidates('index.html.j2', 'playbooks/site.yml', ['nginx'])).toEqual([
      'playbooks/templates/index.html.j2',
      'templates/index.html.j2',
      'playbooks/index.html.j2',
      'roles/nginx/templates/index.html.j2',
    ])
    expect(templateCandidates('../etc/passwd', 'site.yml', [])).toEqual([])
    expect(templateCandidates('/abs', 'site.yml', [])).toEqual([])
    expect(templateCandidates('{{ x }}.j2', 'site.yml', [])).toEqual([])
  })
})
