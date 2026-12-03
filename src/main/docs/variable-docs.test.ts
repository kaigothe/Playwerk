import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { buildVariableDocs } from './variable-docs'

let root: string
const put = async (path: string, text: string) => {
  await mkdir(join(root, path, '..'), { recursive: true })
  await writeFile(join(root, path), text)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'playwerk-docs-'))
})

describe('buildVariableDocs', () => {
  it('collects the documented variables of all YAML files, with their place', async () => {
    await put('group_vars/all.yml', '#| The port.\nweb_port: 80\nundocumented: 1\n')
    await put('roles/web/defaults/main.yml', '#| Where the files are.\n#| More **text**.\nweb_root: /srv\n')
    expect(await buildVariableDocs(root)).toEqual({
      web_port: { markdown: 'The port.', path: 'group_vars/all.yml', line: 2 },
      web_root: { markdown: 'Where the files are.\nMore **text**.', path: 'roles/web/defaults/main.yml', line: 3 },
    })
  })

  it('keeps the first of a name documented twice, in path order', async () => {
    await put('b/vars.yml', '#| second\nname: 1\n')
    await put('a/vars.yml', '#| first\nname: 1\n')
    expect((await buildVariableDocs(root))['name']).toMatchObject({ markdown: 'first', path: 'a/vars.yml' })
  })

  it('skips encrypted files, other file types, .git and node_modules', async () => {
    await put('vault.yml', '$ANSIBLE_VAULT;1.1;AES256\n#| nope\nsecret: 1\n')
    await put('notes.txt', '#| nope\ntext: 1\n')
    await put('.git/x.yml', '#| nope\ngit_var: 1\n')
    await put('node_modules/p/x.yml', '#| nope\nnm_var: 1\n')
    expect(await buildVariableDocs(root)).toEqual({})
  })

  it('does not take a name like __proto__ for anything special', async () => {
    await put('vars.yml', '#| trick\n__proto__: 1\n#| other\nconstructor: 2\n')
    const docs = await buildVariableDocs(root)
    expect(Object.keys(docs).sort()).toEqual(['__proto__', 'constructor'].sort())
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})
