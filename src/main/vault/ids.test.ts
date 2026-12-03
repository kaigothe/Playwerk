import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { discoverVaultIds, vaultIdsFromAnsibleCfg } from './ids'

describe('vaultIdsFromAnsibleCfg', () => {
  it('reads the IDs of vault_identity_list, with their sources', () => {
    expect(
      vaultIdsFromAnsibleCfg(
        '[defaults]\nvault_identity_list = dev@prompt, prod@./pass.sh, ci@/etc/ci-pass\n',
      ),
    ).toEqual(['dev', 'prod', 'ci'])
  })

  it('reads vault_identity, and a password file as the default vault', () => {
    expect(vaultIdsFromAnsibleCfg('[defaults]\nvault_identity = staging\n')).toEqual(['staging'])
    expect(vaultIdsFromAnsibleCfg('[defaults]\nvault_password_file = .vault-pass\n')).toEqual([
      'default',
    ])
  })

  it('looks only in [defaults], and ignores comments and empty values', () => {
    expect(
      vaultIdsFromAnsibleCfg(
        '# vault_identity = no\n[ssh_connection]\nvault_identity = other\n[defaults]\n; vault_identity = nope\nvault_identity =\nforks = 5\n',
      ),
    ).toEqual([])
  })

  it('takes ":" as well as "=", and Windows line endings', () => {
    expect(vaultIdsFromAnsibleCfg('[defaults]\r\nvault_identity: dev\r\n')).toEqual(['dev'])
  })

  it('is empty for an empty file', () => {
    expect(vaultIdsFromAnsibleCfg('')).toEqual([])
  })
})

describe('discoverVaultIds', () => {
  const folder = () => mkdtemp(join(tmpdir(), 'playwerk-vault-'))

  it('joins the IDs of the project file and of ansible.cfg, without duplicates', async () => {
    const root = await folder()
    await writeFile(
      join(root, 'ansible.cfg'),
      '[defaults]\nvault_identity_list = dev@prompt, prod@prompt\n',
    )
    expect(await discoverVaultIds(root, ['staging', 'dev'])).toEqual(['staging', 'dev', 'prod'])
  })

  it('works without an ansible.cfg', async () => {
    expect(await discoverVaultIds(await folder(), ['dev'])).toEqual(['dev'])
    expect(await discoverVaultIds(await folder(), [])).toEqual([])
  })

  it('drops an ID that is not a plain label, because it ends up in a command line', async () => {
    const root = await folder()
    await writeFile(
      join(root, 'ansible.cfg'),
      '[defaults]\nvault_identity_list = ok@prompt, a b@prompt, $(id)@prompt, -x@prompt\n',
    )
    expect(await discoverVaultIds(root, ['--help', '../x', 'good.id-1'])).toEqual([
      'good.id-1',
      'ok',
    ])
  })
})
