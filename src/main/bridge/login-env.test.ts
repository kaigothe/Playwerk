import { writeFile, chmod, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildToolEnv,
  fallbackToolDirs,
  mergePaths,
  parseEnvOutput,
  readLoginShellEnv,
} from './login-env'

describe('parseEnvOutput', () => {
  it('reads variables between the markers and ignores shell greetings', () => {
    const output = [
      'Last login: Thu Dec  3 on ttys001',
      '__PLAYWERK_ENV_START__',
      'HOME=/Users/kai',
      'PATH=/opt/homebrew/bin:/usr/bin',
      'EMPTY=',
      '__PLAYWERK_ENV_END__',
      'logout',
    ].join('\n')
    expect(parseEnvOutput(output)).toEqual({
      HOME: '/Users/kai',
      PATH: '/opt/homebrew/bin:/usr/bin',
      EMPTY: '',
    })
  })

  it('keeps multi-line values together and values with "="', () => {
    const output = '__PLAYWERK_ENV_START__\nFN=() {\n  echo a=b\n}\nX=a=b\n__PLAYWERK_ENV_END__'
    expect(parseEnvOutput(output)).toEqual({ FN: '() {\n  echo a=b\n}', X: 'a=b' })
  })

  it('returns nothing when the markers are missing', () => {
    expect(parseEnvOutput('PATH=/usr/bin')).toEqual({})
  })
})

describe('mergePaths', () => {
  it('keeps order, drops duplicates and empty entries', () => {
    expect(mergePaths('/a:/b:', '/b:/c', undefined)).toBe(['/a', '/b', '/c'].join(delimiter))
  })
})

describe('readLoginShellEnv', () => {
  async function fakeShell(script: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-shell-'))
    const path = join(dir, 'fake-shell')
    await writeFile(path, `#!/bin/sh\n${script}\n`)
    await chmod(path, 0o755)
    return path
  }

  it('reads the environment of a shell, started interactive and as login shell', async () => {
    const shell = await fakeShell(
      'echo "$@" > /dev/null; echo __PLAYWERK_ENV_START__; echo PATH=/from/login/shell; echo FLAGS="$1"; echo __PLAYWERK_ENV_END__',
    )
    expect(await readLoginShellEnv({ shell })).toEqual({
      PATH: '/from/login/shell',
      FLAGS: '-ilc',
    })
  })

  it('gives up after the time limit instead of hanging the app', async () => {
    const shell = await fakeShell('sleep 30')
    const started = Date.now()
    expect(await readLoginShellEnv({ shell, timeoutMs: 300 })).toBeUndefined()
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('returns undefined when the shell fails or does not exist', async () => {
    expect(await readLoginShellEnv({ shell: await fakeShell('exit 3') })).toBeUndefined()
    expect(await readLoginShellEnv({ shell: '/no/such/shell' })).toBeUndefined()
  })
})

describe('buildToolEnv', () => {
  it('puts the login shell PATH first', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playwerk-shell-'))
    const shell = join(dir, 'sh')
    await writeFile(
      shell,
      '#!/bin/sh\necho __PLAYWERK_ENV_START__; echo PATH=/opt/homebrew/bin:/usr/bin; echo __PLAYWERK_ENV_END__\n',
    )
    await chmod(shell, 0o755)
    const env = await buildToolEnv({ PATH: '/usr/bin:/bin', LANG: 'de_DE.UTF-8' }, { shell })
    expect(env['PATH']).toBe(['/opt/homebrew/bin', '/usr/bin', '/bin'].join(delimiter))
    expect(env['LANG']).toBe('de_DE.UTF-8')
  })

  it('adds the usual tool folders when the login shell cannot be read', async () => {
    const env = await buildToolEnv({ PATH: '/usr/bin' }, { shell: '/no/such/shell' })
    expect(env['PATH']?.split(delimiter)).toEqual(['/usr/bin', ...fallbackToolDirs()])
  })
})
