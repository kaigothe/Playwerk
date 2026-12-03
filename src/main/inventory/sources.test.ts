import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { discoverInventorySources, insideProject, inventoriesFromAnsibleCfg } from './sources'

describe('inventoriesFromAnsibleCfg', () => {
  it('reads the list from [defaults] only', () => {
    expect(
      inventoriesFromAnsibleCfg('[defaults]\ninventory = a/hosts, b\n[other]\ninventory = c'),
    ).toEqual(['a/hosts', 'b'])
    expect(inventoriesFromAnsibleCfg('[other]\ninventory = c')).toEqual([])
    expect(inventoriesFromAnsibleCfg('# inventory = x\n[defaults]\n')).toEqual([])
  })
})

describe('insideProject', () => {
  it.each([
    ['inventory/hosts.yml', 'inventory/hosts.yml'],
    ['/p/inv', 'inv'],
    ['./inv', 'inv'],
  ])('%s → %s', (path, expected) => expect(insideProject('/p', path)).toBe(expected))

  it.each(['../x', '/etc/hosts', '', '.', '/p'])('refuses %j', (path) => {
    expect(insideProject('/p', path)).toBeUndefined()
  })
})

describe('discoverInventorySources', () => {
  it('puts the configured and ansible.cfg ones first, adds the usual ones, drops doubles and missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playwerk-inv-'))
    await mkdir(join(root, 'inventory'))
    await writeFile(join(root, 'inventory/hosts.yml'), '')
    await writeFile(join(root, 'inventory/hosts.ini'), '')
    await writeFile(
      join(root, 'ansible.cfg'),
      '[defaults]\ninventory = inventory/hosts.ini, gone\n',
    )
    const found = await discoverInventorySources(root, 'inventory/hosts.yml', [
      'inventory',
      'inventory/hosts.yml',
    ])
    expect(found).toEqual({
      sources: ['inventory/hosts.yml', 'inventory/hosts.ini', 'inventory'],
      preferred: 'inventory/hosts.yml',
    })
  })

  it('has no preferred one when only the usual places are there', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playwerk-inv-'))
    await mkdir(join(root, 'inventory'))
    expect(await discoverInventorySources(root, undefined, ['inventory'])).toEqual({
      sources: ['inventory'],
      preferred: undefined,
    })
  })
})
