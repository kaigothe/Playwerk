import { describe, expect, it } from 'vitest'
import { languageFor } from './languages'

describe('languageFor', () => {
  it.each([
    ['site.yml', 'yaml'],
    ['playbooks/deploy.yaml', 'yaml'],
    ['SITE.YML', 'yaml'],
    ['roles/web/templates/nginx.conf.j2', 'jinja2'],
    ['motd.j2', 'jinja2'],
    ['page.html.jinja2', 'jinja2'],
    ['ansible.cfg', 'ini'],
    ['inventory/hosts.ini', 'ini'],
    ['inventory/hosts', 'ini'],
    ['inventory', 'ini'],
    ['README.md', 'markdown'],
    ['scripts/run.sh', 'shell'],
    ['Makefile', 'plaintext'],
    ['notes.txt', 'plaintext'],
    ['.gitignore', 'plaintext'],
    ['archive.tar.gz', 'plaintext'],
    ['.hidden', 'plaintext'],
  ])('%s is %s', (path, expected) => {
    expect(languageFor(path)).toBe(expected)
  })

  it('a .j2 template is Jinja2 whatever it is a template for', () => {
    expect(languageFor('site.yml.j2')).toBe('jinja2')
  })
})
