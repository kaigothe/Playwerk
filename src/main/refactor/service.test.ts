import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RefactorError, RefactorService } from './service'

let root: string
let service: RefactorService

const write = async (path: string, text: string) => {
  await mkdir(join(root, path, '..'), { recursive: true })
  await writeFile(join(root, path), text)
}
const read = (path: string) => readFile(join(root, path), 'utf8')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'playwerk-refactor-'))
  service = new RefactorService({
    getRoot: async () => root,
    inventorySources: async () => ['inventory/hosts'],
  })
  await write(
    'site.yml',
    '- hosts: all\n  vars:\n    port: 80\n  tasks:\n    - debug:\n        msg: "{{ port }}"\n',
  )
  await write('group_vars/all.yml', 'port: 8080\r\nname: x\r\n')
  await write('inventory/hosts', '[web]\nweb01 port=81\n')
  await write('.git/config', 'port: 1\n')
  await write('node_modules/x/a.yml', 'port: 1\n')
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('RefactorService', () => {
  it('plans without writing, skipping .git and node_modules, and reads the inventory file', async () => {
    const plan = await service.plan('variable', 'port', 'http_port')
    expect(plan.hits.map((hit) => hit.path)).toEqual([
      'group_vars/all.yml',
      'inventory/hosts',
      'site.yml',
      'site.yml',
    ])
    expect(await read('site.yml')).toContain('port: 80')
  })

  it('applies all places but the excluded ones, keeping line endings, and undoes it', async () => {
    const plan = await service.plan('variable', 'port', 'http_port')
    const skipped = plan.hits.find((hit) => hit.path === 'inventory/hosts')!
    const done = await service.apply(plan.id, [skipped.id])
    expect(done).toMatchObject({ files: 2, places: 3 })
    expect(await read('site.yml')).toBe(
      '- hosts: all\n  vars:\n    http_port: 80\n  tasks:\n    - debug:\n        msg: "{{ http_port }}"\n',
    )
    expect(await read('group_vars/all.yml')).toBe('http_port: 8080\r\nname: x\r\n')
    expect(await read('inventory/hosts')).toBe('[web]\nweb01 port=81\n')

    expect(await service.undo(done.id)).toEqual({ files: 2 })
    expect(await read('site.yml')).toContain('    port: 80')
    expect(await read('group_vars/all.yml')).toBe('port: 8080\r\nname: x\r\n')
  })

  it('refuses to apply when a file changed after the preview, and writes nothing', async () => {
    const plan = await service.plan('variable', 'port', 'http_port')
    await write('site.yml', '- hosts: all\n  vars:\n    port: 81\n')
    await expect(service.apply(plan.id, [])).rejects.toMatchObject({ reason: 'stale' })
    expect(await read('group_vars/all.yml')).toBe('port: 8080\r\nname: x\r\n')
  })

  it('refuses to undo when a file was edited since, and a plan is applied once', async () => {
    const plan = await service.plan('variable', 'port', 'http_port')
    const done = await service.apply(plan.id, [])
    await expect(service.apply(plan.id, [])).rejects.toBeInstanceOf(RefactorError)
    await write('site.yml', 'edited\n')
    await expect(service.undo(done.id)).rejects.toMatchObject({ reason: 'changed' })
    expect(await read('group_vars/all.yml')).toBe('http_port: 8080\r\nname: x\r\n')
  })

  it('has nothing to do for an unknown name, and does not keep it as a plan to apply', async () => {
    const plan = await service.plan('variable', 'nothing_here', 'x')
    expect(plan.hits).toEqual([])
    expect(await service.apply(plan.id, [])).toMatchObject({ files: 0, places: 0 })
  })
})
