import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ConfigWriteError,
  describeSyntaxError,
  parseProjectConfig,
  readProjectConfig,
  withDrift,
  withEnvironments,
  withCleanupIgnore,
} from './config'

const json = (value: unknown) => JSON.stringify(value, null, 2)

describe('parseProjectConfig', () => {
  it('reads a complete file', () => {
    expect(
      parseProjectConfig(
        json({ version: 1, inventory: 'inventory/hosts.yml', vaultIds: ['dev', 'prod-eu'] }),
      ),
    ).toEqual({
      status: 'ok',
      config: {
        version: 1,
        inventory: 'inventory/hosts.yml',
        vaultIds: ['dev', 'prod-eu'],
        environments: [],
      },
    })
  })

  it('needs only the version; the rest has defaults', () => {
    expect(parseProjectConfig('{ "version": 1 }')).toEqual({
      status: 'ok',
      config: { version: 1, vaultIds: [], environments: [] },
    })
  })

  it('ignores keys a newer app may have written', () => {
    expect(parseProjectConfig(json({ version: 1, theme: 'blue' }))).toMatchObject({
      status: 'ok',
    })
  })

  it('names the line of a JSON syntax error', () => {
    expect(parseProjectConfig('{\n  "version": 1,\n  "inventory": ,\n}\n')).toEqual({
      status: 'invalid',
      error: 'json-syntax',
      detail: "line 3: unexpected ','",
    })
  })

  it.each([
    ['an empty file', ''],
    ['text that is not JSON', 'version: 1'],
    ['a half-written file', '{ "version": 1, '],
  ])('reports %s as a syntax error', (_name, text) => {
    expect(parseProjectConfig(text)).toMatchObject({ status: 'invalid', error: 'json-syntax' })
  })

  it.each([
    ['an array', '[1, 2]', 'the file must contain a JSON object'],
    ['a number', '5', 'the file must contain a JSON object'],
    ['null', 'null', 'the file must contain a JSON object'],
    ['a missing version', json({ inventory: 'x' }), 'version:'],
    ['a version of the wrong type', json({ version: '1' }), 'version:'],
    ['an inventory of the wrong type', json({ version: 1, inventory: 5 }), 'inventory:'],
    ['vault ids that are not a list', json({ version: 1, vaultIds: 'dev' }), 'vaultIds:'],
    ['a vault id with odd characters', json({ version: 1, vaultIds: ['a b'] }), 'vaultIds.0:'],
  ])('rejects %s with a message that names the key', (_name, text, start) => {
    const result = parseProjectConfig(text)
    expect(result).toMatchObject({ status: 'invalid', error: 'schema' })
    expect((result as { detail: string }).detail.startsWith(start)).toBe(true)
  })

  it.each(['/etc/hosts', '../outside/hosts.yml', 'a/../../b'])(
    'rejects an inventory outside the project: %s',
    (inventory) => {
      expect(parseProjectConfig(json({ version: 1, inventory }))).toMatchObject({
        status: 'invalid',
        error: 'schema',
        detail: expect.stringContaining('inventory:'),
      })
    },
  )

  it('says when the file is from a newer version', () => {
    expect(parseProjectConfig('{ "version": 2 }')).toEqual({
      status: 'invalid',
      error: 'unsupported-version',
      detail: '2',
    })
  })
})

describe('describeSyntaxError', () => {
  const text = '{\n  "version": 1,\n  "inventory": ,\n}\n'

  it('names the line and the problem, whatever the engine says', () => {
    expect(describeSyntaxError(text, new SyntaxError('whatever the engine says'))).toBe(
      "line 3: unexpected ','",
    )
  })

  it("falls back to the engine's message for text it finds nothing wrong with", () => {
    expect(describeSyntaxError('{"a":1}', new SyntaxError('engine says no'))).toBe('engine says no')
    expect(describeSyntaxError('{"a":1}', 'boom')).toBe('unreadable JSON')
  })
})

describe('readProjectConfig', () => {
  const folder = () => mkdtemp(join(tmpdir(), 'playwerk-cfg-'))

  it('is none when there is no file, and when only the folder is there', async () => {
    const empty = await folder()
    expect(await readProjectConfig(empty)).toEqual({ status: 'none' })
    await mkdir(join(empty, '.playwerk'))
    expect(await readProjectConfig(empty)).toEqual({ status: 'none' })
  })

  it('reads .playwerk/project.json', async () => {
    const root = await folder()
    await mkdir(join(root, '.playwerk'))
    await writeFile(join(root, '.playwerk/project.json'), json({ version: 1, vaultIds: ['dev'] }))
    expect(await readProjectConfig(root)).toEqual({
      status: 'ok',
      config: { version: 1, vaultIds: ['dev'], environments: [] },
    })
  })

  it('does not read the old playwerk.yml', async () => {
    const root = await folder()
    await writeFile(join(root, 'playwerk.yml'), 'version: 1\n')
    expect(await readProjectConfig(root)).toEqual({ status: 'none' })
  })

  it('treats .playwerk that is a file, not a folder, as no project file', async () => {
    const root = await folder()
    await writeFile(join(root, '.playwerk'), 'x')
    expect(await readProjectConfig(root)).toEqual({ status: 'none' })
  })

  it('refuses a file that is far too large', async () => {
    const root = await folder()
    await mkdir(join(root, '.playwerk'))
    await writeFile(
      join(root, '.playwerk/project.json'),
      `{ "version": 1, "note": "${'x'.repeat(300 * 1024)}" }`,
    )
    expect(await readProjectConfig(root)).toMatchObject({
      status: 'invalid',
      detail: 'the file is too large',
    })
  })
})

describe('environments', () => {
  const prod = { name: 'prod', groups: ['prod'], color: 'red', protection: 'high' }

  it('are read, with the protection defaulting to none', () => {
    const state = parseProjectConfig(
      json({ version: 1, environments: [prod, { name: 'dev', groups: ['dev'], color: 'green' }] }),
    )
    expect(state).toMatchObject({
      status: 'ok',
      config: {
        environments: [prod, { name: 'dev', groups: ['dev'], color: 'green', protection: 'none' }],
      },
    })
  })

  it.each([
    ['a colour that is not in the palette', { ...prod, color: 'url(x)' }],
    ['a name with odd characters', { ...prod, name: '<b>' }],
    ['a group name with a dash', { ...prod, groups: ['a-b'] }],
    ['a protection level that does not exist', { ...prod, protection: 'max' }],
  ])('refuse %s', (_name, entry) => {
    expect(parseProjectConfig(json({ version: 1, environments: [entry] }))).toMatchObject({
      status: 'invalid',
      error: 'schema',
    })
  })

  it('refuse two with the same name, and more than 20', () => {
    expect(
      parseProjectConfig(json({ version: 1, environments: [prod, { ...prod, name: 'PROD' }] })),
    ).toMatchObject({
      status: 'invalid',
    })
    const many = Array.from({ length: 21 }, (_, i) => ({ ...prod, name: `e${i}` }))
    expect(parseProjectConfig(json({ version: 1, environments: many }))).toMatchObject({
      status: 'invalid',
    })
  })
})

describe('withEnvironments', () => {
  const prod = {
    name: 'prod',
    groups: ['prod'],
    color: 'red' as const,
    protection: 'high' as const,
  }

  it('writes the environments and keeps everything else in the file', () => {
    const text = withEnvironments(
      json({ version: 1, inventory: 'inv', vaultIds: ['a'], future: { x: 1 } }),
      [prod],
    )
    expect(JSON.parse(text)).toEqual({
      version: 1,
      inventory: 'inv',
      vaultIds: ['a'],
      future: { x: 1 },
      environments: [prod],
    })
    expect(text.endsWith('\n')).toBe(true)
  })

  it('starts a file when there is none, and leaves the key out when there are no environments', () => {
    expect(JSON.parse(withEnvironments(undefined, [prod]))).toEqual({
      version: 1,
      environments: [prod],
    })
    expect(JSON.parse(withEnvironments(json({ version: 1, environments: [prod] }), []))).toEqual({
      version: 1,
    })
  })

  it('does not touch a file that is not JSON, and refuses bad environments', () => {
    expect(() => withEnvironments('{ broken', [prod])).toThrow(ConfigWriteError)
    expect(() => withEnvironments('[1]', [prod])).toThrow(ConfigWriteError)
    expect(() => withEnvironments(undefined, [{ ...prod, color: 'x' as never }])).toThrow(
      ConfigWriteError,
    )
  })
})

describe('drift checks in the project file', () => {
  const file = (drift: unknown) => JSON.stringify({ version: 1, drift })

  it('reads the checks and the interval', () => {
    const state = parseProjectConfig(
      file({
        checks: [{ playbook: 'site.yml', limit: 'web,!web-3', inventory: 'inventory/hosts.yml' }],
        intervalMinutes: 60,
      }),
    )
    expect(state).toMatchObject({
      status: 'ok',
      config: {
        drift: {
          checks: [{ playbook: 'site.yml', limit: 'web,!web-3', inventory: 'inventory/hosts.yml' }],
          intervalMinutes: 60,
        },
      },
    })
  })

  it('takes six hours when the interval is left out', () => {
    const state = parseProjectConfig(file({ checks: [{ playbook: 'site.yml' }] }))
    expect(state).toMatchObject({ status: 'ok', config: { drift: { intervalMinutes: 360 } } })
  })

  it('refuses a playbook outside the project, a bad pattern and an interval that is too short', () => {
    for (const drift of [
      { checks: [{ playbook: '../x.yml' }] },
      { checks: [{ playbook: '/etc/x.yml' }] },
      { checks: [{ playbook: 'a.yml', limit: 'web; rm -rf /' }] },
      { checks: [{ playbook: 'a.yml' }], intervalMinutes: 1 },
    ])
      expect(parseProjectConfig(file(drift))).toMatchObject({ status: 'invalid', error: 'schema' })
  })

  it('writes the checks and leaves the rest of the file alone; no checks remove the key', () => {
    const existing = JSON.stringify({ version: 1, vaultIds: ['dev'] })
    const written = withDrift(existing, { checks: [{ playbook: 'site.yml' }], intervalMinutes: 15 })
    expect(JSON.parse(written)).toEqual({
      version: 1,
      vaultIds: ['dev'],
      drift: { checks: [{ playbook: 'site.yml' }], intervalMinutes: 15 },
    })
    expect(JSON.parse(withDrift(written, { checks: [], intervalMinutes: 15 }))).toEqual({
      version: 1,
      vaultIds: ['dev'],
    })
    expect(() =>
      withDrift(existing, { checks: [{ playbook: '../x' }], intervalMinutes: 60 }),
    ).toThrow(ConfigWriteError)
  })
})

describe('exceptions of the clean-up report in the project file', () => {
  const entry = { kind: 'unused-role', name: 'shared', reason: 'used by another project' } as const

  it('reads them and keeps them out when there are none', () => {
    const text = JSON.stringify({ version: 1, cleanup: { ignore: [entry] } })
    const state = parseProjectConfig(text)
    expect(state.status === 'ok' && state.config.cleanup?.ignore).toEqual([entry])
    const none = parseProjectConfig(JSON.stringify({ version: 1, cleanup: { ignore: [] } }))
    expect(none.status === 'ok' && none.config.cleanup).toBeUndefined()
  })

  it('refuses an exception with no name and no path, a short reason or a path outside the project', () => {
    for (const bad of [
      { kind: 'unused-role', reason: 'no place named' },
      { kind: 'unused-role', name: 'x', reason: 'a' },
      { kind: 'unused-file', path: '../x', reason: 'outside the project' },
      { kind: 'something-else', name: 'x', reason: 'unknown kind' },
    ]) {
      const state = parseProjectConfig(JSON.stringify({ version: 1, cleanup: { ignore: [bad] } }))
      expect(state.status).toBe('invalid')
    }
  })

  it('writes them and leaves the rest of the file, also what a newer app wrote; an empty list removes the key', () => {
    const existing = JSON.stringify({ version: 1, vaultIds: ['dev'], future: { a: 1 } })
    const written = JSON.parse(withCleanupIgnore(existing, [entry]))
    expect(written).toMatchObject({
      vaultIds: ['dev'],
      future: { a: 1 },
      cleanup: { ignore: [entry] },
    })
    expect(JSON.parse(withCleanupIgnore(JSON.stringify(written), [])).cleanup).toBeUndefined()
    expect(() =>
      withCleanupIgnore(existing, [{ kind: 'unused-role', reason: 'no name' }]),
    ).toThrow()
    expect(() => withCleanupIgnore('not json', [entry])).toThrow()
  })
})
