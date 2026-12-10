import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { vaultOverview } from '../../src/main/vault/overview'

// A made-up secret, assembled here so that nothing that looks like one sits in the source.
const SECRET = ['hunter', 'two', 'plain'].join('-')
const HEADER = '$ANSIBLE_VAULT;1.1;AES256'
const labelled = '$ANSIBLE_VAULT;1.2;AES256;prod'

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'playwerk-overview-'))
  for (const [path, text] of Object.entries(files)) {
    const absolute = join(root, path)
    await mkdir(join(absolute, '..'), { recursive: true })
    await writeFile(absolute, text)
  }
  return root
}

describe('vaultOverview', () => {
  it('finds whole encrypted files with their ID, by header and not by name', async () => {
    const root = await project({
      'group_vars/all/vault.yml': `${HEADER}\n6162\n`,
      'secrets.txt': `${labelled}\n6162\n`,
      'plain.yml': 'a: 1\n',
    })
    const found = await vaultOverview(root)
    expect(found.files).toEqual([
      { path: 'group_vars/all/vault.yml', id: 'default' },
      { path: 'secrets.txt', id: 'prod' },
    ])
    expect(found.incomplete).toBe(false)
  })

  it('finds inline values with their variable, line and ID, several to a file', async () => {
    const root = await project({
      'group_vars/web.yml': [
        'name: web',
        'db_password: !vault |',
        `  ${labelled}`,
        '  6162',
        'api_key: !vault |',
        `  ${HEADER}`,
        '  6364',
        'port: 80',
        '',
      ].join('\n'),
    })
    const found = await vaultOverview(root)
    expect(found.values).toEqual([
      { path: 'group_vars/web.yml', line: 2, name: 'db_password', id: 'prod' },
      { path: 'group_vars/web.yml', line: 5, name: 'api_key', id: 'default' },
    ])
    expect(found.gaps).toEqual([])
  })

  it('finds secrets in plain text by the scanner’s rule, without passing the value on', async () => {
    const root = await project({
      'group_vars/all.yml': `db_password: ${SECRET}\nport: 80\n`,
      'ok.yml': 'greeting: hello\n',
    })
    const found = await vaultOverview(root)
    expect(found.gaps).toEqual([{ path: 'group_vars/all.yml', line: 1, variable: 'db_password' }])
    expect(JSON.stringify(found)).not.toContain(SECRET)
  })

  it('leaves out generated folders and says when the project is bigger than what it looks at', async () => {
    const root = await project({
      'node_modules/x/vault.yml': `${HEADER}\n6162\n`,
      '.ansible/collections/c.yml': `db_password: ${SECRET}\n`,
      'real.yml': `${HEADER}\n6162\n`,
    })
    const found = await vaultOverview(root)
    expect(found.files.map((file) => file.path)).toEqual(['real.yml'])
    expect(found.gaps).toEqual([])

    const big: Record<string, string> = {}
    for (let i = 0; i < 3010; i++) big[`f${i}.txt`] = 'x'
    expect((await vaultOverview(await project(big))).incomplete).toBe(true)
  })
})
