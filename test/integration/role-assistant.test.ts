import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  checkRequest,
  generateRole,
  namingWarnings,
  type RoleRequest,
} from '../../src/shared/role-assistant'
import { execFileAsync, hasCommand, isCI } from './helpers'

const lintAvailable = await hasCommand('ansible-lint')
const docAvailable = await hasCommand('ansible-doc')

const request: RoleRequest = {
  name: 'webserver',
  purpose: 'Installs and configures the web server.',
  platforms: ['Debian', 'Ubuntu'],
  molecule: true,
  author: 'Kai',
  variables: [
    {
      name: 'webserver_port',
      description: 'The port the server listens on.',
      type: 'int',
      default: '80',
      required: false,
    },
    {
      name: 'webserver_domain',
      description: 'The name of the site.',
      type: 'str',
      default: '',
      required: true,
    },
    {
      name: 'webserver_modules',
      description: 'Modules to switch on.\nOne per entry.',
      type: 'list',
      default: '[rewrite, ssl]',
      required: false,
    },
    { name: 'webserver_tls', description: '', type: 'bool', default: 'false', required: false },
  ],
}

async function onDisk(files: { path: string; content: string }[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'playwerk-role-'))
  for (const file of files) {
    await mkdir(dirname(join(root, file.path)), { recursive: true })
    await writeFile(join(root, file.path), file.content)
  }
  return root
}

describe('the role assistant', () => {
  it('makes the files of the role from the answers', () => {
    expect(checkRequest(request)).toEqual([])
    const files = generateRole(request, 'en')
    const byPath = Object.fromEntries(files.map((file) => [file.path, file.content]))
    expect(Object.keys(byPath).sort()).toEqual([
      'roles/webserver/README.md',
      'roles/webserver/defaults/main.yml',
      'roles/webserver/files/.gitkeep',
      'roles/webserver/handlers/main.yml',
      'roles/webserver/meta/argument_specs.yml',
      'roles/webserver/meta/main.yml',
      'roles/webserver/molecule/default/converge.yml',
      'roles/webserver/molecule/default/molecule.yml',
      'roles/webserver/molecule/default/verify.yml',
      'roles/webserver/tasks/main.yml',
      'roles/webserver/templates/.gitkeep',
      'roles/webserver/vars/main.yml',
    ])
    expect(byPath['roles/webserver/defaults/main.yml']).toBe(
      [
        '---',
        '# Default values of the role webserver (the easiest to override)',
        '#| The port the server listens on.',
        'webserver_port: 80',
        '#| Modules to switch on.',
        '#| One per entry.',
        'webserver_modules:',
        '  - rewrite',
        '  - ssl',
        'webserver_tls: false',
        '',
      ].join('\n'),
    )
    expect(byPath['roles/webserver/meta/argument_specs.yml']).toContain('required: true')
    expect(byPath['roles/webserver/meta/main.yml']).toContain('name: Debian')
    // The README is what the documentation export would make of the role: the table is there.
    expect(byPath['roles/webserver/README.md']).toContain(
      '| `webserver_domain` | str |  | ✓ | The name of the site. |',
    )
    expect(byPath['roles/webserver/README.md']).toContain('<!-- playwerk:start -->')
  })

  it('leaves the Molecule files out when they are not wanted, and a default out for a required variable', () => {
    const files = generateRole({ ...request, molecule: false }, 'de')
    expect(files.some((file) => file.path.includes('molecule'))).toBe(false)
    const defaults = files.find((file) => file.path.endsWith('defaults/main.yml'))!.content
    expect(defaults).not.toContain('webserver_domain')
  })

  it('warns about a variable that does not start with the name of the role, which ansible-lint would flag', () => {
    expect(namingWarnings(request)).toEqual([])
    const odd = {
      ...request,
      variables: [...request.variables, { ...request.variables[0]!, name: 'port' }],
    }
    expect(namingWarnings(odd)).toEqual([4])
    expect(checkRequest(odd)).toEqual([])
  })

  it('says what is wrong with the answers', () => {
    expect(checkRequest({ ...request, name: 'Bad Name' })).toContainEqual({
      field: 'name',
      code: 'invalid',
    })
    expect(checkRequest({ ...request, purpose: 'a\nb' })).toContainEqual({
      field: 'purpose',
      code: 'multiline',
    })
    const problems = checkRequest({
      ...request,
      variables: [
        { ...request.variables[0]!, name: 'ok', default: 'abc' },
        { ...request.variables[0]!, name: '1bad' },
        { ...request.variables[0]!, name: 'ok', default: '' },
        { ...request.variables[0]!, name: 'lst', type: 'list', default: '{a: 1}' },
        { ...request.variables[0]!, name: 'flag', type: 'bool', default: 'yes' },
      ],
    })
    expect(problems).toEqual([
      { field: 'variable', index: 0, code: 'default' },
      { field: 'variable', index: 1, code: 'name' },
      { field: 'variable', index: 2, code: 'duplicate' },
      { field: 'variable', index: 3, code: 'default' },
      { field: 'variable', index: 4, code: 'default' },
    ])
  })

  it.skipIf(!lintAvailable && !isCI)(
    'makes a role that passes ansible-lint',
    async () => {
      const root = await onDisk(generateRole(request, 'de'))
      // `#|` documentation lines are comments to Ansible; ansible-lint wants a space after the `#`.
      // Playwerk drops that one finding on those lines (src/main/check/doc-lines.ts), so does this test.
      const found = await execFileAsync(
        'ansible-lint',
        ['--offline', '-f', 'json', 'roles/webserver'],
        { cwd: root },
      ).then(
        (done) => done.stdout,
        (error: { stdout: string }) => error.stdout,
      )
      const findings = JSON.parse(found || '[]') as Array<{
        check_name: string
        location: {
          path: string
          lines?: { begin: number }
          positions?: { begin: { line: number } }
        }
      }>
      const real: string[] = []
      for (const finding of findings) {
        const text = (await readFile(join(root, finding.location.path), 'utf8')).split('\n')
        const at = finding.location.lines?.begin ?? finding.location.positions?.begin.line ?? 0
        const line = text[at - 1] ?? ''
        if (finding.check_name === 'yaml[comments]' && line.trimStart().startsWith('#|')) continue
        real.push(`${finding.check_name} ${finding.location.path}:${at}`)
      }
      expect(real).toEqual([])
    },
    120_000,
  )

  it.skipIf(!docAvailable && !isCI)(
    'makes argument specs that Ansible reads',
    async () => {
      const root = await onDisk(generateRole(request, 'de'))
      const { stdout } = await execFileAsync(
        'ansible-doc',
        ['-t', 'role', '--json', 'webserver', '-r', 'roles'],
        {
          cwd: root,
        },
      )
      const doc = JSON.parse(stdout) as Record<
        string,
        {
          entry_points: Record<
            string,
            { options: Record<string, { required?: boolean; type?: string }> }
          >
        }
      >
      const options = doc['webserver']!.entry_points['main']!.options
      expect(options['webserver_domain']).toMatchObject({ required: true, type: 'str' })
      expect(options['webserver_port']).toMatchObject({ type: 'int' })
    },
    60_000,
  )
})
