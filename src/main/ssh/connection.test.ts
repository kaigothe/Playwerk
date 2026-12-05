import { describe, expect, it } from 'vitest'
import { mergeConnection, parseProxyJump, proxyJumpFromArgs, sshConfigFor } from './connection'

const CONFIG = `
Host web*
  User deploy
  Port 2200
  IdentityFile ~/.ssh/web_key
Host web2
  HostName 10.0.0.2
  User other
Host bastion
  HostName bastion.example.org
  User jump
Host *
  User fallback
  ProxyJump jump@bastion
`

describe('ssh_config', () => {
  it('takes the first value per option, as OpenSSH does', () => {
    const c = sshConfigFor(CONFIG, 'web2')
    expect(c).toMatchObject({
      user: 'deploy',
      port: 2200,
      hostName: '10.0.0.2',
      proxyJump: 'jump@bastion',
    })
    expect(c.identityFiles).toEqual(['~/.ssh/web_key'])
  })

  it('skips Match blocks', () => {
    expect(sshConfigFor('Match host x\n  User nope\nHost *\n  User yes\n', 'x').user).toBe('yes')
  })
})

describe('merged connection data', () => {
  it('lets the inventory beat ssh_config, which beats the defaults', () => {
    const c = mergeConnection(
      'web1',
      { ansible_user: 'ops', ansible_host: '192.0.2.5' },
      CONFIG,
      'kai',
    )
    expect(c).toMatchObject({ host: '192.0.2.5', user: 'ops', port: 2200 })
    expect(c.origin).toMatchObject({
      host: 'inventory',
      user: 'inventory',
      port: 'ssh-config',
      identityFiles: 'ssh-config',
    })
    const bare = mergeConnection('db1', {}, '', 'kai')
    expect(bare).toMatchObject({ host: 'db1', user: 'kai', port: 22, proxyJump: [] })
    expect(bare.origin.host).toBe('default')
  })

  it('reads ProxyJump from the inventory args and reports what it does not understand', () => {
    const c = mergeConnection(
      'a',
      { ansible_ssh_common_args: '-o StrictHostKeyChecking=no -J ops@bastion:2222' },
      '',
      'kai',
    )
    expect(c.proxyJump).toEqual([{ host: 'bastion', user: 'ops', port: 2222 }])
    expect(c.unsupported).toEqual(['-o StrictHostKeyChecking=no'])
    expect(c.origin.proxyJump).toBe('inventory')
  })

  it('takes a password from the inventory variables', () => {
    expect(mergeConnection('a', { ansible_password: 'x' }, '', 'kai').password).toBe('x')
  })

  it('parses several jump hosts and "none"', () => {
    expect(parseProxyJump('a,u@b:2')).toEqual([{ host: 'a' }, { host: 'b', user: 'u', port: 2 }])
    expect(parseProxyJump('none')).toBe('none')
    expect(proxyJumpFromArgs('-o ProxyJump=x').jump).toBe('x')
  })
})
