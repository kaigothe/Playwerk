import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runDocsCli } from '../../src/main/docs-export/cli'
import { exportDocs } from '../../src/main/docs-export/export'

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'playwerk-docs-'))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return root
}

const files = {
  'roles/web/defaults/main.yml': '#| The port.\nweb_port: 80\n',
  'roles/web/tasks/main.yml': '- name: x\n  ansible.builtin.ping:\n',
  'roles/web/README.md': '# My web role\n\nWritten by hand.\n',
  'roles/db/tasks/main.yml': '- ansible.builtin.ping:\n',
  'site.yml': '- hosts: all\n  roles:\n    - web\n',
  'inventory/hosts.yml': 'all:\n  hosts:\n    h1:\n',
}

describe('exportDocs', () => {
  it('writes the READMEs and the HTML site, keeping what a person wrote in a README', async () => {
    const root = await project(files)
    const result = await exportDocs(root, 'demo', { readme: true, html: true, language: 'en' })
    expect(result.readmes.sort()).toEqual(['roles/db/README.md', 'roles/web/README.md'])
    expect(result.html.sort()).toEqual([
      'docs/html/index.html',
      'docs/html/inventory.html',
      'docs/html/playbooks.html',
      'docs/html/roles.html',
      'docs/html/variables.html',
    ])
    const web = await readFile(join(root, 'roles/web/README.md'), 'utf8')
    expect(web.startsWith('# My web role\n\nWritten by hand.')).toBe(true)
    expect(web).toContain('<!-- playwerk:start -->')
    expect(web).toContain('| `web_port` |')
    expect(await readFile(join(root, 'roles/db/README.md'), 'utf8')).toContain('# db')
    expect(await readFile(join(root, 'docs/html/roles.html'), 'utf8')).toContain('id="role-web"')
  })

  it('changes nothing the second time, and --check says so without writing', async () => {
    const root = await project(files)
    await exportDocs(root, 'demo', { readme: true, html: true, language: 'de' })
    const again = await exportDocs(root, 'demo', { readme: true, html: true, language: 'de' })
    expect(again).toMatchObject({ readmes: [], html: [] })

    await writeFile(join(root, 'roles/web/defaults/main.yml'), 'web_port: 8080\nweb_tls: true\n')
    const check = await exportDocs(root, 'demo', {
      readme: true,
      html: false,
      language: 'de',
      check: true,
    })
    expect(check.readmes).toEqual(['roles/web/README.md'])
    expect(await readFile(join(root, 'roles/web/README.md'), 'utf8')).not.toContain('web_tls')
  })

  it('writes the HTML into a folder of its own choice', async () => {
    const root = await project(files)
    const out = await mkdtemp(join(tmpdir(), 'playwerk-docs-out-'))
    const result = await exportDocs(root, 'demo', {
      readme: false,
      html: true,
      language: 'de',
      outDir: out,
    })
    expect(result.readmes).toEqual([])
    expect(result.htmlDir).toBe(out)
    expect(await readFile(join(out, 'index.html'), 'utf8')).toContain('<title>')
  })
})

describe('playwerk docs', () => {
  it('writes both by default, and says it is up to date the next time', async () => {
    const root = await project(files)
    const first = await runDocsCli([], root)
    expect(first.exitCode).toBe(0)
    expect(first.stdout).toContain('written: roles/web/README.md')
    expect(first.stdout).toContain('written: docs/html/index.html')
    expect(await runDocsCli([], root)).toMatchObject({
      exitCode: 0,
      stdout: 'Documentation is up to date.\n',
    })
  })

  it('--check exits with 1 when something would change and writes nothing', async () => {
    const root = await project(files)
    const result = await runDocsCli(['--check', '--readme'], root)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('would change: roles/web/README.md')
    expect(await readFile(join(root, 'roles/web/README.md'), 'utf8')).toBe(
      '# My web role\n\nWritten by hand.\n',
    )
  })

  it('refuses unknown options and a missing value', async () => {
    const root = await project(files)
    expect((await runDocsCli(['--nope'], root)).exitCode).toBe(2)
    expect((await runDocsCli(['--lang', 'fr'], root)).exitCode).toBe(2)
    expect((await runDocsCli(['--out'], root)).exitCode).toBe(2)
    expect((await runDocsCli(['--help'], root)).stdout).toContain('Usage: playwerk docs')
  })
})
