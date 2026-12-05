import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { lookup, summarize } from '../../src/shared/project-model/query'
import { ModelService } from '../../src/main/model/service'
import { fixtureProject } from './helpers'

let root: string
let service: ModelService

beforeEach(async () => {
  root = join(await mkdtemp(join(tmpdir(), 'playwerk-model-')), 'project')
  await cp(fixtureProject, root, { recursive: true })
  service = new ModelService({
    getRoot: () => Promise.resolve(root),
    inventorySources: () => Promise.resolve(['inventory/hosts.yml']),
  })
})

/** The 1-based line of the first line of a file that starts with `key:`. */
async function lineOfKey(path: string, key: string): Promise<number> {
  const lines = (await readFile(join(root, path), 'utf8')).split('\n')
  return lines.findIndex((line) => new RegExp(`^\\s*${key}:`).test(line)) + 1
}

describe('the model of the test project', () => {
  it('finds every definition of a variable, with file, line and level', async () => {
    const info = lookup(await service.model(), 'http_port')
    const places = info.definitions.map((d) => `${d.path}:${d.line}:${d.source}`)
    expect(places).toContain(
      `inventory/group_vars/all.yml:${await lineOfKey('inventory/group_vars/all.yml', 'http_port')}:inventory-dir-group-all`,
    )
    expect(places).toContain(
      `inventory/group_vars/dev.yml:${await lineOfKey('inventory/group_vars/dev.yml', 'http_port')}:inventory-dir-group`,
    )
    expect(places).toContain(
      `inventory/host_vars/prod-web-01.yml:${await lineOfKey('inventory/host_vars/prod-web-01.yml', 'http_port')}:inventory-dir-host`,
    )
    // Group and host scopes are named.
    expect(info.definitions.find((d) => d.path.endsWith('prod-web-01.yml'))!.scope).toEqual({
      kind: 'host',
      name: 'prod-web-01',
    })
    expect(info.definitions.find((d) => d.path.endsWith('dev.yml'))!.scope).toEqual({
      kind: 'group',
      name: 'dev',
    })
  })

  it('knows the encrypted file and the encrypted inline value of the prod group, by name only', async () => {
    const model = await service.model()
    expect(model.encryptedFiles).toContain('inventory/group_vars/prod/vault.yml')
    const password = lookup(model, 'db_password').definitions
    expect(password).toHaveLength(1)
    expect(password[0]).toMatchObject({
      certainty: 'encrypted',
      value: '',
      source: 'inventory-dir-group',
      scope: { kind: 'group', name: 'prod' },
    })
  })

  it('adds the names of an encrypted file when they can be read, never their values', async () => {
    const file = 'inventory/group_vars/prod/vault.yml'
    const read = (path: string) =>
      Promise.resolve(path === file ? ['vault_api_key', 'vault_token'] : undefined)
    const model = await service.modelWithVaultNames(read)
    expect(model.encryptedFiles).not.toContain(file)
    expect(lookup(model, 'vault_api_key').definitions).toEqual([
      expect.objectContaining({
        certainty: 'encrypted',
        value: '',
        path: file,
        source: 'inventory-dir-group',
        scope: { kind: 'group', name: 'prod' },
      }),
    ])
    expect(lookup(model, 'vault_token').definitions).toHaveLength(1)
    // Locked: nothing is added and the file stays "unknown content".
    const locked = await service.modelWithVaultNames(() => Promise.resolve(undefined))
    expect(locked.encryptedFiles).toContain(file)
    expect(lookup(locked, 'vault_api_key').definitions).toHaveLength(0)
  })

  it('marks what a run decides (set_fact, register, include_vars) as dynamic, with the reason', async () => {
    await writeFile(
      join(root, 'playbooks/dynamic.yml'),
      [
        '- hosts: localhost',
        '  tasks:',
        '    - ansible.builtin.set_fact:',
        '        computed: 1',
        '      register: outcome',
        '    - ansible.builtin.include_vars: "{{ which }}.yml"',
        '',
      ].join('\n'),
    )
    const dynamic = (await service.model()).definitions.filter(
      (d) => d.path === 'playbooks/dynamic.yml',
    )
    expect(dynamic.map((d) => [d.name, d.certainty])).toEqual([
      ['outcome', 'dynamic'],
      ['computed', 'dynamic'],
      ['(include_vars "{{ which }}.yml")', 'dynamic'],
    ])
    expect(dynamic.every((d) => d.reason)).toBe(true)
  })

  it('summarises, and has no file it cannot read', async () => {
    const summary = summarize(await service.model())
    expect(summary.definitions).toBeGreaterThan(10)
    expect(summary.variables).toBeGreaterThan(5)
    expect(summary.problems).toEqual([])
  })

  it('finds where a variable is used', async () => {
    const info = lookup(await service.model(), 'playwerk_output_dir')
    expect(info.definitions.length).toBeGreaterThan(0)
    expect(info.usages.length).toBeGreaterThan(0)
    expect(info.usages.every((usage) => usage.line >= 1)).toBe(true)
  })
})

describe('keeping up with the files', () => {
  it('sees a new file, a changed file and a deleted file at the next question', async () => {
    expect(lookup(await service.model(), 'brand_new_var').definitions).toEqual([])
    await writeFile(join(root, 'inventory/group_vars/extra.yml'), 'brand_new_var: 1\n')
    expect(lookup(await service.model(), 'brand_new_var').definitions.map((d) => d.path)).toEqual([
      'inventory/group_vars/extra.yml',
    ])

    // A change: the time of the file moves on, so it is read again.
    await new Promise((resolve) => setTimeout(resolve, 20))
    await writeFile(
      join(root, 'inventory/group_vars/extra.yml'),
      'brand_new_var: 1\nanother_var: 2\n',
    )
    expect(lookup(await service.model(), 'another_var').definitions).toHaveLength(1)

    const { unlink } = await import('node:fs/promises')
    await unlink(join(root, 'inventory/group_vars/extra.yml'))
    expect(lookup(await service.model(), 'brand_new_var').definitions).toEqual([])
  })

  it('starts again for another project', async () => {
    await service.model()
    const other = join(await mkdtemp(join(tmpdir(), 'playwerk-model-other-')), 'p')
    await cp(fixtureProject, other, { recursive: true })
    await writeFile(join(other, 'inventory/group_vars/only_here.yml'), 'only_here_var: 1\n')
    root = other
    expect(lookup(await service.model(), 'only_here_var').definitions).toHaveLength(1)
  })
})
