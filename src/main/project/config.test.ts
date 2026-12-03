import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseProjectConfig, readProjectConfig } from './config'

describe('parseProjectConfig', () => {
  it('reads a complete file', () => {
    expect(
      parseProjectConfig(
        'version: 1\ninventory: inventory/hosts.yml\nvault_ids:\n  - dev\n  - prod-eu\n',
      ),
    ).toEqual({
      status: 'ok',
      config: { version: 1, inventory: 'inventory/hosts.yml', vaultIds: ['dev', 'prod-eu'] },
    })
  })

  it('needs only the version; the rest has defaults', () => {
    expect(parseProjectConfig('version: 1')).toEqual({
      status: 'ok',
      config: { version: 1, vaultIds: [] },
    })
  })

  it('ignores keys a newer app may have written', () => {
    expect(parseProjectConfig('version: 1\nfuture_feature: true\n')).toMatchObject({ status: 'ok' })
  })

  it('names the line of a YAML syntax error', () => {
    const result = parseProjectConfig('version: 1\ninventory: [unclosed\n')
    expect(result).toMatchObject({ status: 'invalid', error: 'yaml-syntax' })
    expect((result as { detail: string }).detail).toMatch(/^line \d+: /)
  })

  it.each([
    ['not a mapping', '- a\n- b\n', 'the file must contain key: value pairs'],
    ['empty file', '', 'the file must contain key: value pairs'],
    ['missing version', 'inventory: x', 'version:'],
    ['version of the wrong type', 'version: "one"', 'version:'],
    ['inventory of the wrong type', 'version: 1\ninventory: 5', 'inventory:'],
    ['vault_ids not a list', 'version: 1\nvault_ids: dev', 'vault_ids:'],
    ['vault id with odd characters', 'version: 1\nvault_ids: ["a b"]', 'vault_ids.0:'],
  ])('rejects %s with a message that names the key', (_name, text, start) => {
    const result = parseProjectConfig(text)
    expect(result).toMatchObject({ status: 'invalid', error: 'schema' })
    expect((result as { detail: string }).detail.startsWith(start)).toBe(true)
  })

  it.each(['/etc/hosts', '../outside/hosts.yml', 'a/../../b'])(
    'rejects an inventory outside the project: %s',
    (inventory) => {
      expect(parseProjectConfig(`version: 1\ninventory: ${inventory}`)).toMatchObject({
        status: 'invalid',
        error: 'schema',
        detail: expect.stringContaining('inventory:'),
      })
    },
  )

  it('says when the file is from a newer version', () => {
    expect(parseProjectConfig('version: 2')).toEqual({
      status: 'invalid',
      error: 'unsupported-version',
      detail: '2',
    })
  })
})

describe('readProjectConfig', () => {
  it('is none when there is no file', async () => {
    expect(await readProjectConfig(await mkdtemp(join(tmpdir(), 'playwerk-cfg-')))).toEqual({
      status: 'none',
    })
  })

  it('refuses a file that is far too large', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'playwerk-cfg-'))
    await writeFile(join(folder, 'playwerk.yml'), `version: 1\n# ${'x'.repeat(300 * 1024)}\n`)
    expect(await readProjectConfig(folder)).toMatchObject({
      status: 'invalid',
      detail: 'the file is too large',
    })
  })
})
