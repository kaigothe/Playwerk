import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CleanupService } from '../../src/main/cleanup/service'
import { ModelService } from '../../src/main/model/service'

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'playwerk-cleanup-'))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return root
}

function serviceFor(root: string): CleanupService {
  const model = new ModelService({
    getRoot: () => Promise.resolve(root),
    inventorySources: () => Promise.resolve(['inventory']),
  })
  return new CleanupService({ getRoot: () => Promise.resolve(root), model: () => model.model() })
}

describe('the clean-up report of a project on disk', () => {
  it('finds each kind of leftover, and leaves out what is used', async () => {
    const root = await project({
      'inventory/group_vars/all.yml': 'used_port: 80\nleftover: 1\nrepeated: x\n',
      'inventory/group_vars/web.yml': 'repeated: x\n',
      'site.yml': [
        '- hosts: all',
        '  roles:',
        '    - used_role',
        '  tasks:',
        '    - ansible.builtin.template:',
        '        src: used.j2',
        '        dest: /x',
        '    - ansible.builtin.debug:',
        '        msg: "{{ used_port }} {{ repeated }} {{ nowhere }}"',
        '',
      ].join('\n'),
      'templates/used.j2': 'port={{ used_port }}\n',
      'templates/orphan.j2': 'x\n',
      'roles/used_role/tasks/main.yml': '- ansible.builtin.ping:\n',
      'roles/lonely/tasks/main.yml': '- ansible.builtin.ping:\n',
      // Collections Ansible installed into the project are not the user's own work.
      '.ansible/collections/x/vars.yml': 'collection_var: 1\nuses: "{{ ghost }}"\n',
    })
    const report = await serviceFor(root).report()
    const summary = report.findings.map((f) => `${f.kind}:${f.name ?? f.path}:${f.certainty}`)
    expect(summary).toEqual([
      'unused-variable:leftover:sure',
      'undefined-variable:nowhere:unsure',
      'redundant-definition:repeated:sure',
      'unused-role:lonely:sure',
      'unused-template:orphan.j2:sure',
    ])
    expect(report.incomplete).toBe(false)
    expect(JSON.stringify(report)).not.toContain('collection_var')
  })

  it('refuses without a project', async () => {
    const service = new CleanupService({
      getRoot: () => Promise.resolve(undefined),
      model: () => Promise.reject(new Error('no')),
    })
    await expect(service.report()).rejects.toThrow('No project')
  })
})

describe('exceptions and taking a variable out', () => {
  const files = {
    'inventory/group_vars/all.yml': '# ports\nleftover: 1\nkeep: 2\n',
    'site.yml': '- hosts: all\n  tasks:\n    - ansible.builtin.debug:\n        msg: "{{ keep }}"\n',
    'roles/lonely/tasks/main.yml': '- ansible.builtin.ping:\n',
  }

  it('leaves a finding out once an exception with a reason is recorded, keeps the rest of the config, and takes it back', async () => {
    const root = await project({
      ...files,
      '.playwerk/project.json': '{ "version": 1, "vaultIds": ["dev"], "future": { "x": 1 } }\n',
    })
    const service = serviceFor(root)
    expect((await service.report()).findings.map((f) => f.name)).toEqual(['leftover', 'lonely'])
    await service.ignore({
      kind: 'unused-role',
      name: 'lonely',
      reason: 'wird von einem anderen Projekt genutzt',
    })
    const after = await service.report()
    expect(after.findings.map((f) => f.name)).toEqual(['leftover'])
    expect(after.ignored).toEqual([
      { kind: 'unused-role', name: 'lonely', reason: 'wird von einem anderen Projekt genutzt' },
    ])
    const raw = JSON.parse(await readFile(join(root, '.playwerk/project.json'), 'utf8'))
    expect(raw.future).toEqual({ x: 1 })
    expect(raw.vaultIds).toEqual(['dev'])
    await service.unignore({ kind: 'unused-role', name: 'lonely' })
    expect((await service.report()).findings.map((f) => f.name)).toEqual(['leftover', 'lonely'])
    expect(
      JSON.parse(await readFile(join(root, '.playwerk/project.json'), 'utf8')).cleanup,
    ).toBeUndefined()
  })

  it('refuses an exception without a reason', async () => {
    const service = serviceFor(await project(files))
    await expect(service.ignore({ kind: 'unused-role', name: 'x', reason: 'a' })).rejects.toThrow()
  })

  it('shows what taking a variable out changes, and does it only at the place the report meant', async () => {
    const root = await project(files)
    const service = serviceFor(root)
    const preview = await service.previewRemoval('inventory/group_vars/all.yml', 'leftover', 2)
    expect(preview).toMatchObject({ ok: true })
    expect(preview.ok && preview.lines.filter((l) => l.removed).map((l) => l.text)).toEqual([
      'leftover: 1',
    ])
    expect(await service.removeVariable('inventory/group_vars/all.yml', 'leftover', 3)).toEqual({
      ok: false,
      reason: 'not-found',
    })
    expect(await service.removeVariable('inventory/group_vars/all.yml', 'leftover', 2)).toEqual({
      ok: true,
    })
    expect(await readFile(join(root, 'inventory/group_vars/all.yml'), 'utf8')).toBe(
      '# ports\nkeep: 2\n',
    )
    expect((await service.report()).findings.map((f) => f.name)).toEqual(['lonely'])
  })

  it('does not follow a path out of the project', async () => {
    const service = serviceFor(await project(files))
    await expect(service.previewRemoval('../outside.yml', 'a', 1)).rejects.toThrow()
  })
})
