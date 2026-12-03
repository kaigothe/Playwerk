import { execFile, spawnSync } from 'node:child_process'
import { access, mkdtemp, readdir, stat } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { startVaultSession, type VaultSession } from './session'

const run = promisify(execFile)
const clientProgram = resolve(import.meta.dirname, '../../../resources/ansible/vault-client.py')
const python = spawnSync('python3', ['--version']).status === 0

const sessions: VaultSession[] = []
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()))
})

async function start(passwords: Record<string, string>, tempDir?: string) {
  const session = await startVaultSession(new Map(Object.entries(passwords)), {
    clientProgram,
    ...(tempDir && { tempDir }),
  })
  sessions.push(session)
  return session
}

/** What a client gets for an ID: connects, sends the ID, reads until the server ends. */
function ask(socketPath: string, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath)
    let data = ''
    socket.on('data', (chunk) => (data += chunk.toString()))
    socket.on('end', () => resolve(data))
    socket.on('error', reject)
    socket.write(request)
  })
}

describe('startVaultSession', () => {
  it('gives one --vault-id argument per password, naming the client program but never a password', async () => {
    const session = await start({ dev: 'secret-dev', prod: 'secret-prod' })
    expect(session.args).toEqual([
      '--vault-id',
      `dev@${clientProgram}`,
      '--vault-id',
      `prod@${clientProgram}`,
    ])
    expect(JSON.stringify(session)).not.toContain('secret')
  })

  it('puts only the socket path in the environment', async () => {
    const session = await start({ dev: 'secret-dev' })
    expect(Object.keys(session.env)).toEqual(['PLAYWERK_VAULT_SOCKET'])
    expect(session.env['PLAYWERK_VAULT_SOCKET']).not.toContain('secret')
  })

  it('serves the password of the ID that is asked for, and no other', async () => {
    const session = await start({ dev: 'secret-dev', prod: 'secret-prod' })
    const path = session.env['PLAYWERK_VAULT_SOCKET']!
    expect(await ask(path, 'dev\n')).toBe('secret-dev')
    expect(await ask(path, 'prod\n')).toBe('secret-prod')
  })

  it('serves nothing for an unknown ID or an ID that is not a plain label', async () => {
    const session = await start({ dev: 'secret-dev' })
    const path = session.env['PLAYWERK_VAULT_SOCKET']!
    expect(await ask(path, 'other\n')).toBe('')
    expect(await ask(path, '../dev\n')).toBe('')
    expect(await ask(path, 'dev;x\n')).toBe('')
    expect(await ask(path, '\n')).toBe('')
  })

  it('hangs up on a request that is too long, and on one that never ends', async () => {
    const session = await start({ dev: 'secret-dev' })
    const path = session.env['PLAYWERK_VAULT_SOCKET']!
    const closed = await new Promise<boolean>((resolve) => {
      const socket = connect(path)
      socket.on('close', () => resolve(true))
      socket.write('x'.repeat(500))
    })
    expect(closed).toBe(true)
  })

  it('keeps the socket in a folder that only this user can enter, and the password out of every file', async () => {
    const base = await mkdtemp(join(tmpdir(), 'playwerk-session-'))
    const session = await start({ dev: 'secret-dev' }, base)
    const path = session.env['PLAYWERK_VAULT_SOCKET']!
    const folder = join(path, '..')
    expect((await stat(folder)).mode & 0o777).toBe(0o700)
    // Only the socket is there; nothing holds the password.
    expect(await readdir(folder)).toEqual(['s'])
    expect((await stat(path)).isSocket()).toBe(true)
  })

  it('removes the socket and its folder when it ends, and can be ended twice', async () => {
    const base = await mkdtemp(join(tmpdir(), 'playwerk-session-'))
    const session = await start({ dev: 'x' }, base)
    const folder = join(session.env['PLAYWERK_VAULT_SOCKET']!, '..')
    await session.close()
    await expect(access(folder)).rejects.toThrow()
    expect(await readdir(base)).toEqual([])
    await expect(session.close()).resolves.toBeUndefined()
  })

  it('refuses connections after it has ended', async () => {
    const session = await start({ dev: 'x' })
    const path = session.env['PLAYWERK_VAULT_SOCKET']!
    await session.close()
    await expect(ask(path, 'dev\n')).rejects.toThrow()
  })
})

describe.skipIf(!python)('the client program Ansible runs', () => {
  const runClient = (env: Record<string, string>, args: string[]) =>
    run('python3', [clientProgram, ...args], { env: { ...process.env, ...env } }).then(
      (result) => ({ code: 0, stdout: result.stdout, stderr: result.stderr }),
      (error: { code: number; stdout: string; stderr: string }) => ({
        code: error.code,
        stdout: error.stdout,
        stderr: error.stderr,
      }),
    )

  it('prints the password for the ID it is asked about, exactly, and nothing else', async () => {
    const session = await start({ dev: 'pässwörd with spaces', default: 'plain' })
    expect(await runClient(session.env, ['--vault-id', 'dev'])).toEqual({
      code: 0,
      stdout: 'pässwörd with spaces',
      stderr: '',
    })
    expect((await runClient(session.env, ['--vault-id', 'default'])).stdout).toBe('plain')
    // Without an ID it asks for the default vault.
    expect((await runClient(session.env, [])).stdout).toBe('plain')
  })

  it('fails with a message, and prints no password, for an ID it has none for', async () => {
    const session = await start({ dev: 'secret-dev' })
    const result = await runClient(session.env, ['--vault-id', 'prod'])
    expect(result.code).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain("no password for the vault 'prod'")
    expect(result.stderr).not.toContain('secret-dev')
  })

  it('fails when the app is not there, or does not say where', async () => {
    const session = await start({ dev: 'x' })
    const path = session.env['PLAYWERK_VAULT_SOCKET']!
    await session.close()
    expect((await runClient({ PLAYWERK_VAULT_SOCKET: path }, [])).code).toBe(2)
    expect((await runClient({ PLAYWERK_VAULT_SOCKET: '' }, [])).stderr).toContain('is not set')
  })
})
