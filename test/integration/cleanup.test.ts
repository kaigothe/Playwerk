import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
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
