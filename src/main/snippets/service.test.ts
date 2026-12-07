import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SnippetError, SnippetService } from './service'

const body = '- name: Install ${1:nginx}\n  ansible.builtin.apt:\n    name: ${1:nginx}\n'

async function setup(withProject = true) {
  const base = await mkdtemp(join(tmpdir(), 'playwerk-snip-'))
  const project = join(base, 'project')
  await mkdir(project)
  const service = new SnippetService({
    projectRoot: () => Promise.resolve(withProject ? project : undefined),
    personalDir: () => join(base, 'personal'),
  })
  return { service, project, personal: join(base, 'personal') }
}

describe('the snippets', () => {
  it('saves a team snippet into the project and a personal one into the app data, and lists both', async () => {
    const { service, project, personal } = await setup()
    const team = await service.save({
      scope: 'team',
      name: 'Web server',
      description: 'nginx',
      body,
    })
    const mine = await service.save({ scope: 'personal', name: 'Mein Web', description: '', body })
    expect(team.id).toBe('team:web-server.yml')
    expect(mine.id).toBe('personal:mein-web.yml')
    expect(await readFile(join(project, '.playwerk/snippets/web-server.yml'), 'utf8')).toContain(
      'name: Web server',
    )
    expect(await readFile(join(personal, 'mein-web.yml'), 'utf8')).toContain('name: Mein Web')
    const list = await service.list()
    expect(list.snippets.map((s) => s.id)).toEqual(['team:web-server.yml', 'personal:mein-web.yml'])
    expect(list.snippets[0]).toMatchObject({ name: 'Web server', description: 'nginx', body })
    expect(list.problems).toEqual([])
  })

  it('does not overwrite a snippet with the same name, but numbers the file', async () => {
    const { service } = await setup()
    await service.save({ scope: 'personal', name: 'Same', description: '', body })
    const second = await service.save({ scope: 'personal', name: 'Same', description: '', body })
    expect(second.file).toBe('same-2.yml')
  })

  it('replaces a snippet when asked to', async () => {
    const { service } = await setup()
    const first = await service.save({ scope: 'team', name: 'A', description: '', body })
    const again = await service.save({
      scope: 'team',
      name: 'A renamed',
      description: 'x',
      body,
      replaceId: first.id,
    })
    expect(again.file).toBe(first.file)
    const list = await service.list()
    expect(list.snippets).toHaveLength(1)
    expect(list.snippets[0]!.name).toBe('A renamed')
  })

  it('refuses a body that is no list of tasks, an empty name, and a replace in the other place', async () => {
    const { service } = await setup()
    await expect(
      service.save({ scope: 'team', name: 'x', description: '', body: 'key: value' }),
    ).rejects.toThrow(SnippetError)
    await expect(service.save({ scope: 'team', name: ' ', description: '', body })).rejects.toThrow(
      SnippetError,
    )
    const team = await service.save({ scope: 'team', name: 'T', description: '', body })
    await expect(
      service.save({ scope: 'personal', name: 'T', description: '', body, replaceId: team.id }),
    ).rejects.toThrow(SnippetError)
    // A name that points out of the folder is no file name.
    await expect(
      service.save({ scope: 'team', name: 'x', description: '', body, replaceId: 'team:../x.yml' }),
    ).rejects.toThrow(SnippetError)
  })

  it('reports a broken file and goes on with the others', async () => {
    const { service, project } = await setup()
    await service.save({ scope: 'team', name: 'Good', description: '', body })
    await writeFile(join(project, '.playwerk/snippets/broken.yml'), 'name: x\n')
    await writeFile(join(project, '.playwerk/snippets/notes.txt'), 'not a snippet')
    const list = await service.list()
    expect(list.snippets.map((s) => s.name)).toEqual(['Good'])
    expect(list.problems).toEqual([
      { scope: 'team', file: 'broken.yml', message: 'body is missing' },
    ])
  })

  it('has only the personal snippets without a project, and says so for a team save', async () => {
    const { service } = await setup(false)
    await service.save({ scope: 'personal', name: 'Mine', description: '', body })
    expect((await service.list()).snippets.map((s) => s.scope)).toEqual(['personal'])
    await expect(
      service.save({ scope: 'team', name: 'T', description: '', body }),
    ).rejects.toMatchObject({ reason: 'no-project' })
  })

  it('deletes a snippet, and says when it is gone', async () => {
    const { service } = await setup()
    const snippet = await service.save({ scope: 'team', name: 'Gone', description: '', body })
    await service.remove(snippet.id)
    expect((await service.list()).snippets).toEqual([])
    await expect(service.remove(snippet.id)).rejects.toMatchObject({ reason: 'not-found' })
    await expect(service.remove('team:../../etc/passwd')).rejects.toMatchObject({
      reason: 'not-found',
    })
  })
})
