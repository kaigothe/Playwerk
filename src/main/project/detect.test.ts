import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { detectProject, isDirectory } from './detect'

const fixture = resolve(import.meta.dirname, '../../../test/fixtures/projekt-basis')

async function emptyFolder(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'playwerk-project-'))
}

describe('detectProject', () => {
  it('recognises the test project', async () => {
    const info = await detectProject(fixture)
    expect(info).toMatchObject({
      name: 'projekt-basis',
      looksLikeAnsible: true,
      facts: {
        hasAnsibleCfg: true,
        hasPlaybooksDir: true,
        hasRolesDir: true,
        hasCollectionsRequirements: false,
      },
      config: { status: 'none' },
    })
    expect(info.facts.inventories).toEqual(['inventory'])
  })

  it('says an empty folder is not an Ansible project, without failing', async () => {
    const folder = await emptyFolder()
    const info = await detectProject(folder)
    expect(info.looksLikeAnsible).toBe(false)
    expect(info.facts).toEqual({
      hasAnsibleCfg: false,
      inventories: [],
      hasPlaybooksDir: false,
      hasRolesDir: false,
      hasCollectionsRequirements: false,
    })
    expect(info.config).toEqual({ status: 'none' })
  })

  it('does not count a stray file named like a folder', async () => {
    const folder = await emptyFolder()
    await writeFile(join(folder, 'roles'), 'not a folder')
    expect((await detectProject(folder)).facts.hasRolesDir).toBe(false)
  })

  it.each([
    ['ansible.cfg', 'file'],
    ['playbooks', 'dir'],
    ['roles', 'dir'],
    ['collections/requirements.yml', 'file'],
    ['hosts.ini', 'file'],
    ['inventories', 'dir'],
  ])('one sign of Ansible is enough: %s', async (name, kind) => {
    const folder = await emptyFolder()
    if (kind === 'dir') await mkdir(join(folder, name))
    else {
      await mkdir(join(folder, name, '..'), { recursive: true })
      await writeFile(join(folder, name), '')
    }
    expect((await detectProject(folder)).looksLikeAnsible).toBe(true)
  })

  it('counts a .playwerk/project.json as a sign too, even a broken one', async () => {
    const folder = await emptyFolder()
    await mkdir(join(folder, '.playwerk'))
    await writeFile(join(folder, '.playwerk/project.json'), '{ "version": [')
    const info = await detectProject(folder)
    expect(info.looksLikeAnsible).toBe(true)
    expect(info.config).toMatchObject({ status: 'invalid', error: 'json-syntax' })
  })

  it('reads the config of the project', async () => {
    const folder = await emptyFolder()
    await mkdir(join(folder, '.playwerk'))
    await writeFile(
      join(folder, '.playwerk/project.json'),
      JSON.stringify({ version: 1, inventory: 'inventory/hosts.yml', vaultIds: ['dev', 'prod'] }),
    )
    expect((await detectProject(folder)).config).toEqual({
      status: 'ok',
      config: {
        version: 1,
        inventory: 'inventory/hosts.yml',
        vaultIds: ['dev', 'prod'],
        environments: [],
      },
    })
  })
})

describe('isDirectory', () => {
  it('is true for folders only', async () => {
    expect(await isDirectory(fixture)).toBe(true)
    expect(await isDirectory(join(fixture, 'ansible.cfg'))).toBe(false)
    expect(await isDirectory(join(fixture, 'nope'))).toBe(false)
  })
})
