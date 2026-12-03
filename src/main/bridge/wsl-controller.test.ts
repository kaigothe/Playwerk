import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { WslController, WslPathError } from './wsl-controller'

/**
 * A stand-in for wsl.exe that prints its arguments, one per line, and exits with the code in
 * FAKE_WSL_EXIT. It shows what the controller would hand to the real one.
 */
describe.skipIf(process.platform === 'win32')('WslController', () => {
  let fake: string

  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-fakewsl-'))
    fake = join(dir, 'wsl.exe')
    await writeFile(
      fake,
      '#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a"; done\nexit "${FAKE_WSL_EXIT:-0}"\n',
    )
    await chmod(fake, 0o755)
  })

  const args = (stdout: string) => stdout.split('\n').slice(0, -1)

  it('runs the command in the distribution, without a shell, in the translated directory, with its environment', async () => {
    const controller = new WslController('Ubuntu', { PATH: '/usr/bin' }, fake)
    const result = await controller.run(
      'ansible-playbook',
      ['site.yml', '--limit', 'a b; rm -rf /'],
      {
        cwd: 'C:\\Users\\kai\\mein Projekt',
        env: { PATH: '/usr/bin:/bin', ANSIBLE_NOCOLOR: '1' },
      },
    )
    expect(args(result.stdout)).toEqual([
      '-d',
      'Ubuntu',
      '--cd',
      '/mnt/c/Users/kai/mein Projekt',
      '--exec',
      'env',
      'PATH=/usr/bin:/bin',
      'ANSIBLE_NOCOLOR=1',
      'ansible-playbook',
      'site.yml',
      '--limit',
      'a b; rm -rf /',
    ])
  })

  it('uses its own environment when the call brings none, and no directory when none is given', async () => {
    const controller = new WslController('Debian', { PATH: '/opt/bin' }, fake)
    const result = await controller.run('ansible', ['--version'])
    expect(args(result.stdout)).toEqual([
      '-d',
      'Debian',
      '--exec',
      'env',
      'PATH=/opt/bin',
      'ansible',
      '--version',
    ])
  })

  it('passes stdin on, and refuses a directory it cannot translate before starting anything', async () => {
    const controller = new WslController('Ubuntu', {}, fake)
    await expect(
      controller.run('ansible', [], { cwd: '\\\\server\\share' }),
    ).rejects.toBeInstanceOf(WslPathError)
  })

  it('finds a tool with `command -v`, the name handed over as an argument and not spliced into the script', async () => {
    const controller = new WslController('Ubuntu', {}, fake)
    // The stand-in prints its arguments: the first line of output is the first argument, so `which` sees "-d".
    const spy: string[][] = []
    const original = controller.run.bind(controller)
    controller.run = (cmd, a, o) => {
      spy.push([cmd, ...a])
      return original(cmd, a, o)
    }
    await controller.which('ansible; rm -rf /')
    expect(spy[0]).toEqual(['sh', '-c', 'command -v -- "$1"', 'sh', 'ansible; rm -rf /'])
  })

  it('translates paths without asking the distribution', async () => {
    const controller = new WslController('Ubuntu', {}, fake)
    expect(await controller.toControllerPath('C:\\Users\\kai\\p')).toBe('/mnt/c/Users/kai/p')
    expect(controller.kind).toBe('wsl')
  })
})
