import { cp, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { buildVariableDocs } from '../../src/main/docs/variable-docs'
import { LibraryService } from '../../src/main/library/service'
import { ModelService } from '../../src/main/model/service'
import { execFileAsync, fixtureProject, hasCommand, isCI } from './helpers'

let root: string
let service: LibraryService

beforeEach(async () => {
  root = join(await mkdtemp(join(tmpdir(), 'playwerk-library-')), 'project')
  await cp(fixtureProject, root, { recursive: true })
  const model = new ModelService({
    getRoot: () => Promise.resolve(root),
    inventorySources: () => Promise.resolve(['inventory/hosts.yml']),
  })
  service = new LibraryService({
    getRoot: () => Promise.resolve(root),
    model: () => model.model(),
    docs: (folder) => buildVariableDocs(folder),
  })
})

describe('the library of the test project', () => {
  it('lists variables with description, type, kind, counts and the #| comment', async () => {
    const { entries, problems } = await service.list()
    expect(problems).toEqual([])
    const named = (name: string) => entries.find((entry) => entry.name === name)!

    // Defined by the role and by the inventory: listed as inventory, the role's text still shows.
    expect(named('http_port')).toMatchObject({
      kind: 'inventory',
      documented: true,
      type: 'int',
    })
    expect(named('http_port').docComment).toContain('Port the web server listens on.')
    // Only the role defines it, and argument_specs describes it.
    expect(named('webserver_enable_tls')).toMatchObject({
      kind: 'role',
      roles: ['webserver'],
      description: 'Adds a TLS block to the config.',
      type: 'bool',
      descriptionPath: 'roles/webserver/meta/argument_specs.yml',
    })
    // Nothing describes it.
    expect(named('app_env')).toMatchObject({ documented: false, description: '' })
    expect(named('app_env').definitions).toBeGreaterThan(1)
    expect(named('app_env').usages).toBeGreaterThan(0)
  })

  it("writes a role variable's description to its argument_specs and keeps the file valid for Ansible", async () => {
    const result = await service.setDescription('webserver_enable_tls', {
      description: 'Turns TLS on.',
    })
    expect(result).toEqual({ status: 'ok', path: 'roles/webserver/meta/argument_specs.yml' })
    const text = await readFile(join(root, 'roles/webserver/meta/argument_specs.yml'), 'utf8')
    expect(text).toContain('description: Turns TLS on.')
    expect(text).toContain('default: false')
    expect(text).toContain('short_description: Writes a web server config file.')
    expect(
      (await service.list()).entries.find((entry) => entry.name === 'webserver_enable_tls')!
        .description,
    ).toBe('Turns TLS on.')

    if ((await hasCommand('ansible-doc')) || isCI) {
      // Ansible reads the role's argument specs and still understands them.
      const { stdout } = await execFileAsync('ansible-doc', ['-t', 'role', 'webserver', '-j'], {
        cwd: root,
        env: { ...process.env, ANSIBLE_ROLES_PATH: join(root, 'roles') },
      })
      expect(stdout).toContain('Turns TLS on.')
    }
    if ((await hasCommand('ansible-playbook')) || isCI) {
      await execFileAsync('ansible-playbook', ['--syntax-check', 'playbooks/site.yml'], {
        cwd: root,
        env: process.env,
      })
    }
  })

  it('writes any other variable to docs/variables.yml, creating it', async () => {
    const result = await service.setDescription('app_env', {
      description: 'dev, staging or prod.',
      type: 'str',
      example: 'prod',
    })
    expect(result).toEqual({ status: 'ok', path: 'docs/variables.yml' })
    expect(await readFile(join(root, 'docs/variables.yml'), 'utf8')).toContain(
      'description: dev, staging or prod.',
    )
    expect((await service.list()).entries.find((entry) => entry.name === 'app_env')).toMatchObject({
      documented: true,
      description: 'dev, staging or prod.',
      type: 'str',
      example: 'prod',
      descriptionPath: 'docs/variables.yml',
    })
  })

  it('reports a description file it cannot read instead of overwriting it', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises')
    await mkdir(join(root, 'docs'), { recursive: true })
    await writeFile(join(root, 'docs/variables.yml'), 'variables: [\n')
    expect((await service.list()).problems.map((p) => p.path)).toEqual(['docs/variables.yml'])
    const result = await service.setDescription('app_env', { description: 'x' })
    expect(result.status).toBe('invalid')
    expect(await readFile(join(root, 'docs/variables.yml'), 'utf8')).toBe('variables: [\n')
  })
})
