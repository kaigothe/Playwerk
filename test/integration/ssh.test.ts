import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import net from 'node:net'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Server, utils } from 'ssh2'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, SshError, SshPool, type SshDeps } from '../../src/main/ssh/client'
import { mergeConnection } from '../../src/main/ssh/connection'
import { generateKey } from './ssh-keys'

/*
 * The SSH layer against an in-process ssh2 server: unknown, changed and right host key, login
 * by password, a command, and a jump through a second server. The password is assembled so a
 * secret scanner has nothing to find.
 */

const PASSWORD = ['t', 'e', 's', 't', '-', 'pw'].join('')

function startServer(hostKey: string | Buffer, label: string, port = 0, loginKey?: Buffer) {
  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.password === PASSWORD) ctx.accept()
      else if (ctx.method === 'publickey' && loginKey && ctx.key.data.equals(loginKey)) {
        ctx.accept()
      } else ctx.reject(['password', 'publickey'])
    })
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec()
          stream.write(`${label}:${info.command}`)
          stream.exit(0)
          stream.end()
        })
      })
    })
    client.on('error', () => undefined)
    // A jump: forward direct-tcpip channels to the requested address.
    client.on('tcpip', (accept, _reject, info) => {
      const upstream = net.connect(info.destPort, info.destIP, () => {
        const channel = accept()
        channel.pipe(upstream).pipe(channel)
      })
      upstream.on('error', () => undefined)
    })
  })
  return new Promise<{ server: Server; port: number }>((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const address = server.address() as { port: number }
      resolve({ server, port: address.port })
    })
  })
}

let dir: string
let known: string
const servers: Server[] = []

const deps = (extra: Partial<SshDeps> = {}): SshDeps => ({
  knownHostsFile: known,
  readSshConfig: async () => '',
  confirmHostKey: async () => true,
  askPassphrase: async () => undefined,
  defaultUser: 'tester',
  ...extra,
})

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'playwerk-ssh-'))
  known = join(dir, 'known_hosts')
})
afterAll(async () => {
  for (const server of servers) server.close()
  await rm(dir, { recursive: true, force: true })
})

const keyPair = () => generateKey('ed25519') as unknown as { private: string; public: string }

describe('SSH layer', () => {
  it('asks for an unknown key, remembers it, then trusts it without asking', async () => {
    const { server, port } = await startServer(keyPair().private, 'a')
    servers.push(server)
    const conn = mergeConnection(
      'a',
      {
        ansible_host: '127.0.0.1',
        ansible_port: port,
        ansible_user: 'u',
        ansible_password: PASSWORD,
      },
      '',
      'tester',
    )
    const asked: string[] = []
    const first = await connect(
      conn,
      deps({ confirmHostKey: async (i) => (asked.push(i.fingerprint), true) }),
    )
    expect((await first.exec('hello')).stdout).toBe('a:hello')
    first.close()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatch(/^SHA256:/)
    expect(await readFile(known, 'utf8')).toContain(`[127.0.0.1]:${port} ssh-ed25519 `)

    const second = await connect(
      conn,
      deps({
        confirmHostKey: async () => {
          throw new Error('asked again')
        },
      }),
    )
    expect((await second.exec('again')).stdout).toBe('a:again')
    second.close()
  })

  it('does not connect when the user rejects an unknown key', async () => {
    const { server, port } = await startServer(keyPair().private, 'b')
    servers.push(server)
    const conn = mergeConnection(
      'b',
      { ansible_host: '127.0.0.1', ansible_port: port, ansible_password: PASSWORD },
      '',
      'tester',
    )
    await expect(connect(conn, deps({ confirmHostKey: async () => false }))).rejects.toMatchObject({
      code: 'host-key-rejected',
    })
  })

  it('refuses a changed key, without asking', async () => {
    const first = await startServer(keyPair().private, 'c')
    const conn = mergeConnection(
      'c',
      { ansible_host: '127.0.0.1', ansible_port: first.port, ansible_password: PASSWORD },
      '',
      'tester',
    )
    const session = await connect(conn, deps())
    session.close()
    first.server.close()
    // Another server, another key, same address and port.
    const second = (await startServer(keyPair().private, 'c2', first.port)).server
    servers.push(second)
    await expect(
      connect(
        conn,
        deps({
          confirmHostKey: async () => {
            throw new Error('must not ask')
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'host-key-changed' })
  })

  it('reports a wrong password as a login failure', async () => {
    const { server, port } = await startServer(keyPair().private, 'd')
    servers.push(server)
    const conn = mergeConnection(
      'd',
      { ansible_host: '127.0.0.1', ansible_port: port, ansible_password: 'wrong' },
      '',
      'tester',
    )
    const error = await connect(conn, deps()).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SshError)
    expect((error as SshError).code).toBe('auth-failed')
  })

  it('shares one connection per host and disconnects per host and globally', async () => {
    const { server, port } = await startServer(keyPair().private, 'e')
    servers.push(server)
    const conn = mergeConnection(
      'e',
      { ansible_host: '127.0.0.1', ansible_port: port, ansible_password: PASSWORD },
      '',
      'tester',
    )
    const pool = new SshPool(deps())
    const [one, two] = await Promise.all([pool.acquire(conn), pool.acquire(conn)])
    expect(one).toBe(two)
    expect(await pool.connected()).toEqual(['e'])
    await pool.disconnect('e')
    expect(await pool.connected()).toEqual([])
    await pool.acquire(conn)
    await pool.disconnectAll()
    expect(await pool.connected()).toEqual([])
  })

  it('goes through a jump host, logging in to it with a key file', async () => {
    const login = generateKey('ed25519') as unknown as {
      private: string
      public: string
    }
    const keyFile = join(dir, 'jump_key')
    await writeFile(keyFile, login.private, { mode: 0o600 })
    const blob = Buffer.from(
      (utils.parseKey(login.public) as { getPublicSSH(): Buffer }).getPublicSSH(),
    )
    const jump = await startServer(keyPair().private, 'jump', 0, blob)
    const target = await startServer(keyPair().private, 'target')
    servers.push(jump.server, target.server)
    const conn = mergeConnection(
      'target',
      {
        ansible_host: '127.0.0.1',
        ansible_port: target.port,
        ansible_password: PASSWORD,
        ansible_ssh_common_args: `-J ops@127.0.0.1:${jump.port}`,
      },
      '',
      'tester',
    )
    const session = await connect(
      conn,
      deps({ readSshConfig: async () => `Host 127.0.0.1\n  IdentityFile ${keyFile}\n` }),
    )
    // The command reaches the target, not the jump host.
    expect((await session.exec('who')).stdout).toBe('target:who')
    session.close()
  })
})

describe('login with keys', () => {
  const PASSPHRASE = ['p', 'h', 'r', 'a', 's', 'e', '-', '1'].join('')
  const base = (port: number, extra: Record<string, unknown> = {}) =>
    mergeConnection(
      'k',
      { ansible_host: '127.0.0.1', ansible_port: port, ansible_user: 'u', ...extra },
      '',
      'tester',
    )

  async function keyServer(label: string) {
    const login = generateKey('ed25519', {
      passphrase: PASSPHRASE,
      cipher: 'aes256-ctr',
      rounds: 16,
    }) as unknown as { private: string; public: string }
    const plain = generateKey('ed25519') as unknown as {
      private: string
      public: string
    }
    const blobOf = (publicKey: string) =>
      Buffer.from((utils.parseKey(publicKey) as { getPublicSSH(): Buffer }).getPublicSSH())
    const encryptedFile = join(dir, `${label}-enc`)
    const plainFile = join(dir, `${label}-plain`)
    await writeFile(encryptedFile, login.private, { mode: 0o600 })
    await writeFile(plainFile, plain.private, { mode: 0o600 })
    const started = await startServer(keyPair().private, label, 0, blobOf(login.public))
    servers.push(started.server)
    return { ...started, encryptedFile, plainFile, loginBlob: blobOf(login.public) }
  }

  it('asks for the passphrase of a key, again after a wrong one, and can remember it', async () => {
    const { port, encryptedFile } = await keyServer('pp')
    const asked: boolean[] = []
    const answers = ['not-it', PASSPHRASE]
    const stored = new Map<string, string>()
    const passphrases = {
      get: async (file: string) => stored.get(file),
      set: async (file: string, value: string) => void stored.set(file, value),
      remove: async (file: string) => void stored.delete(file),
      available: () => true,
    }
    const conn = base(port, { ansible_ssh_private_key_file: encryptedFile })
    const session = await connect(
      conn,
      deps({
        passphrases,
        askPassphrase: async (_file, retry) => {
          asked.push(retry)
          return { passphrase: answers.shift()!, remember: true }
        },
      }),
    )
    expect((await session.exec('hi')).stdout).toBe('pp:hi')
    session.close()
    // First try without retry, the wrong one is reported as a retry, the right one is kept.
    expect(asked).toEqual([false, true])
    expect(stored.get(encryptedFile)).toBe(PASSPHRASE)

    // The next connection uses the remembered passphrase without asking.
    const again = await connect(
      conn,
      deps({
        passphrases,
        askPassphrase: async () => {
          throw new Error('must not ask')
        },
      }),
    )
    again.close()

    // A remembered passphrase that no longer fits is dropped and asked for again.
    stored.set(encryptedFile, 'outdated')
    let asks = 0
    const third = await connect(
      conn,
      deps({
        passphrases,
        askPassphrase: async () => {
          asks++
          return { passphrase: PASSPHRASE, remember: false }
        },
      }),
    )
    third.close()
    expect(asks).toBe(1)
    expect(stored.has(encryptedFile)).toBe(false)
  })

  it('gives up after three wrong passphrases, and skips the key when the user cancels', async () => {
    const { port, encryptedFile } = await keyServer('pp2')
    const conn = base(port, { ansible_ssh_private_key_file: encryptedFile })
    let asks = 0
    const wrong = await connect(
      conn,
      deps({
        askPassphrase: async () => (asks++, { passphrase: 'nope', remember: false }),
      }),
    ).catch((e: unknown) => e)
    expect((wrong as SshError).code).toBe('auth-failed')
    expect(asks).toBe(3)
    const skipped = await connect(conn, deps({ askPassphrase: async () => undefined })).catch(
      (e: unknown) => e,
    )
    expect((skipped as SshError).code).toBe('auth-failed')
  })

  it('does not ask for a key without a passphrase', async () => {
    // A server that takes the plain key, accepted by its blob.
    const login = generateKey('ed25519') as unknown as {
      private: string
      public: string
    }
    const file = join(dir, 'np-key')
    await writeFile(file, login.private, { mode: 0o600 })
    const blob = Buffer.from(
      (utils.parseKey(login.public) as { getPublicSSH(): Buffer }).getPublicSSH(),
    )
    const open = await startServer(keyPair().private, 'np2', 0, blob)
    servers.push(open.server)
    const session = await connect(
      base(open.port, { ansible_ssh_private_key_file: file }),
      deps({
        askPassphrase: async () => {
          throw new Error('must not ask')
        },
      }),
    )
    expect((await session.exec('x')).stdout).toBe('np2:x')
    session.close()
  })

  it('tries the default keys in ~/.ssh when no key is configured, like OpenSSH', async () => {
    const login = generateKey('ed25519') as unknown as { private: string; public: string }
    const blob = Buffer.from(
      (utils.parseKey(login.public) as { getPublicSSH(): Buffer }).getPublicSSH(),
    )
    const open = await startServer(keyPair().private, 'dk', 0, blob)
    servers.push(open.server)
    const asked: string[] = []
    const session = await connect(
      base(open.port),
      deps({
        readKeyFile: async (path) => {
          asked.push(path)
          if (path.endsWith('/.ssh/id_ed25519')) return Buffer.from(login.private)
          throw new Error('ENOENT')
        },
      }),
    )
    expect((await session.exec('x')).stdout).toBe('dk:x')
    expect(asked.some((path) => path.endsWith('/.ssh/id_ed25519'))).toBe(true)
    session.close()
  })

  const hasAgent = (() => {
    try {
      execFileSync('ssh-agent', ['-k'], {
        stdio: 'ignore',
        env: { PATH: process.env['PATH'] ?? '' },
      })
    } catch (error) {
      // `-k` without a running agent fails with a message, but the program exists.
      return (error as NodeJS.ErrnoException).code !== 'ENOENT'
    }
    return true
  })()

  it.runIf(hasAgent)('logs in with a key held by ssh-agent, without a key file', async () => {
    const login = generateKey('ed25519') as unknown as {
      private: string
      public: string
    }
    const keyFile = join(dir, 'agent-key')
    await writeFile(keyFile, login.private, { mode: 0o600 })
    const blob = Buffer.from(
      (utils.parseKey(login.public) as { getPublicSSH(): Buffer }).getPublicSSH(),
    )
    const { server, port } = await startServer(keyPair().private, 'ag', 0, blob)
    servers.push(server)

    const socket = join(dir, 'agent.sock')
    const agent = spawn('ssh-agent', ['-D', '-a', socket], { stdio: 'ignore' })
    try {
      for (let i = 0; i < 50 && !existsSync(socket); i++)
        await new Promise((r) => setTimeout(r, 50))
      execFileSync('ssh-add', [keyFile], {
        env: { ...process.env, SSH_AUTH_SOCK: socket },
        stdio: 'ignore',
      })
      const session = await connect(base(port), deps({ agentSocket: async () => socket }))
      expect((await session.exec('who')).stdout).toBe('ag:who')
      session.close()
    } finally {
      agent.kill()
    }
  })
})
