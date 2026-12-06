import { readFile, appendFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { Client, type ClientChannel, type ConnectConfig, type HostVerifier } from 'ssh2'
import { mergeConnection, type SshConnection } from './connection'
import { knownHostsLine, parseKnownHosts, verifyHostKey, fingerprint } from './known-hosts'

/*
 * Direct SSH for the terminal and measurements: the one place that does not go through Ansible.
 * One connection per host, shared by all channels; jump hosts are chained with `forwardOut`.
 */

export interface HostKeyInfo {
  host: string
  port: number
  type: string
  fingerprint: string
}

export class SshError extends Error {
  constructor(
    readonly code:
      | 'host-key-changed'
      | 'host-key-revoked'
      | 'host-key-rejected'
      | 'host-key-ca'
      | 'auth-failed'
      | 'connect-failed',
    message: string,
    readonly detail?: unknown,
  ) {
    super(message)
  }
}

export interface SshDeps {
  knownHostsFile: string
  /** `~/.ssh/config`, read per connection so edits count. */
  readSshConfig: () => Promise<string>
  /** Unknown host key: show the fingerprint and let the user decide. */
  confirmHostKey: (info: HostKeyInfo) => Promise<boolean>
  /** A key file needs a passphrase. */
  askPassphrase: (keyFile: string) => Promise<string | undefined>
  /** The agent socket of the login shell (`SSH_AUTH_SOCK`). */
  agentSocket?: string | undefined
  defaultUser: string
  readKeyFile?: (path: string) => Promise<Buffer>
}

export const defaultDeps = (
  overrides: Pick<SshDeps, 'confirmHostKey' | 'askPassphrase'> & Partial<SshDeps>,
): SshDeps => ({
  knownHostsFile: join(homedir(), '.ssh', 'known_hosts'),
  readSshConfig: () => readFile(join(homedir(), '.ssh', 'config'), 'utf8').catch(() => ''),
  agentSocket: process.env['SSH_AUTH_SOCK'],
  defaultUser: process.env['USER'] ?? 'root',
  ...overrides,
})

/** The key type name inside an SSH public key blob (a length-prefixed string at the start). */
export function keyTypeOf(blob: Buffer): string {
  const length = blob.readUInt32BE(0)
  return blob.subarray(4, 4 + length).toString('ascii')
}

const expandHome = (path: string) => (path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)

async function readKnown(file: string) {
  try {
    return parseKnownHosts(await readFile(file, 'utf8'))
  } catch {
    return []
  }
}

/** Checks the key of one hop against known_hosts, asking the user when the host is new. */
async function checkHostKey(
  deps: SshDeps,
  host: string,
  port: number,
  blob: Buffer,
): Promise<void> {
  const type = keyTypeOf(blob)
  const key = blob.toString('base64')
  const verdict = verifyHostKey(await readKnown(deps.knownHostsFile), host, port, type, key)
  switch (verdict.status) {
    case 'trusted':
      return
    case 'changed':
      throw new SshError(
        'host-key-changed',
        `The key of ${host} has changed (known: ${verdict.known.join(', ')}; now: ${fingerprint(key)}). Someone may be intercepting the connection.`,
      )
    case 'revoked':
      throw new SshError('host-key-revoked', `The key of ${host} is marked as revoked.`)
    case 'unsupported-ca':
      throw new SshError(
        'host-key-ca',
        `${host} is only covered by a certificate authority line in known_hosts, which is not supported.`,
      )
    case 'unknown': {
      const accepted = await deps.confirmHostKey({
        host,
        port,
        type,
        fingerprint: fingerprint(key),
      })
      if (!accepted) throw new SshError('host-key-rejected', `The key of ${host} was not accepted.`)
      await mkdir(dirname(deps.knownHostsFile), { recursive: true, mode: 0o700 })
      await appendFile(deps.knownHostsFile, knownHostsLine(host, port, type, key), { mode: 0o600 })
    }
  }
}

export interface SshSession {
  readonly connection: SshConnection
  exec(command: string): Promise<{ stdout: string; stderr: string; code: number | null }>
  shell(options: { rows: number; cols: number; term?: string }): Promise<ClientChannel>
  /** A command with a terminal (pty), for the interactive shell. */
  terminal(options: {
    rows: number
    cols: number
    command: string
    term?: string
  }): Promise<ClientChannel>
  close(): void
  onClose(listener: () => void): void
}

/** The ssh2 option sets to try, in the order of OpenSSH: agent, key files, password. */
async function authAttempts(
  conn: SshConnection,
  deps: SshDeps,
): Promise<Pick<ConnectConfig, 'agent' | 'privateKey' | 'passphrase' | 'password'>[]> {
  const attempts: Pick<ConnectConfig, 'agent' | 'privateKey' | 'passphrase' | 'password'>[] = []
  if (deps.agentSocket) attempts.push({ agent: deps.agentSocket })
  const read = deps.readKeyFile ?? ((path: string) => readFile(path))
  for (const file of conn.identityFiles) {
    const path = expandHome(file)
    let key: Buffer
    try {
      key = await read(path)
    } catch {
      continue
    }
    const encrypted = /ENCRYPTED/.test(key.toString('utf8', 0, 200)) || key.includes('bcrypt')
    if (encrypted) {
      const passphrase = await deps.askPassphrase(path)
      if (passphrase === undefined) continue
      attempts.push({ privateKey: key, passphrase })
    } else attempts.push({ privateKey: key })
  }
  if (conn.password) attempts.push({ password: conn.password })
  return attempts
}

function open(conn: SshConnection, deps: SshDeps, via?: Client): Promise<Client> {
  return authAttempts(conn, deps).then(async (attempts) => {
    if (attempts.length === 0)
      throw new SshError(
        'auth-failed',
        `No way to log in to ${conn.name}: no agent, key or password.`,
      )
    let last: unknown
    for (const attempt of attempts) {
      try {
        return await connectOnce(conn, deps, attempt, via)
      } catch (error) {
        if (error instanceof SshError && error.code !== 'auth-failed') throw error
        last = error
      }
    }
    throw last
  })
}

function connectOnce(
  conn: SshConnection,
  deps: SshDeps,
  auth: Pick<ConnectConfig, 'agent' | 'privateKey' | 'passphrase' | 'password'>,
  via?: Client,
): Promise<Client> {
  return new Promise<Client>((resolve, reject) => {
    const client = new Client()
    let hostKeyError: SshError | undefined
    const fail = (error: unknown) => {
      client.end()
      reject(hostKeyError ?? error)
    }
    client.once('ready', () => resolve(client))
    client.once('error', (error: Error & { level?: string }) => {
      if (hostKeyError) return fail(hostKeyError)
      fail(
        error.level === 'client-authentication'
          ? new SshError('auth-failed', `Login to ${conn.name} failed: ${error.message}`, error)
          : new SshError(
              'connect-failed',
              `Cannot connect to ${conn.name}: ${error.message}`,
              error,
            ),
      )
    })
    const hostVerifier: HostVerifier = (key: Buffer, verify: (ok: boolean) => void) => {
      checkHostKey(deps, conn.host, conn.port, key).then(
        () => verify(true),
        (error: unknown) => {
          hostKeyError = error instanceof SshError ? error : undefined
          verify(false)
        },
      )
    }
    const base: ConnectConfig = {
      username: conn.user,
      readyTimeout: 20_000,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 3,
      hostVerifier,
      ...auth,
    }
    if (via) {
      via.forwardOut('127.0.0.1', 0, conn.host, conn.port, (error, stream) => {
        if (error)
          return reject(
            new SshError('connect-failed', `Jump to ${conn.host} failed: ${error.message}`, error),
          )
        client.connect({ ...base, sock: stream })
      })
    } else {
      client.connect({ ...base, host: conn.host, port: conn.port })
    }
  })
}

/** Opens a connection to `conn`, through its jump hosts in order. */
export async function connect(conn: SshConnection, deps: SshDeps): Promise<SshSession> {
  const config = await deps.readSshConfig()
  const clients: Client[] = []
  let previous: Client | undefined
  try {
    for (const jump of conn.proxyJump) {
      const hop = mergeConnection(jump.host, {}, config, deps.defaultUser)
      if (jump.user) hop.user = jump.user
      if (jump.port) hop.port = jump.port
      // A jump host without a key of its own is tried with the key of the target (the usual setup); a password is never passed on.
      if (hop.identityFiles.length === 0) hop.identityFiles = conn.identityFiles
      previous = await open(hop, deps, previous)
      clients.push(previous)
    }
    const client = await open(conn, deps, previous)
    clients.push(client)
    return wrap(conn, client, clients)
  } catch (error) {
    for (const client of clients) client.end()
    throw error
  }
}

function wrap(conn: SshConnection, client: Client, all: Client[]): SshSession {
  const listeners: (() => void)[] = []
  let closed = false
  const closedOnce = () => {
    if (closed) return
    closed = true
    for (const listener of listeners) listener()
  }
  client.once('close', closedOnce)
  return {
    connection: conn,
    exec: (command) =>
      new Promise((resolve, reject) => {
        client.exec(command, (error, stream) => {
          if (error) return reject(error)
          let stdout = ''
          let stderr = ''
          stream.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')))
          stream.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
          stream.once('close', (code: number | null) => resolve({ stdout, stderr, code }))
        })
      }),
    shell: ({ rows, cols, term = 'xterm-256color' }) =>
      new Promise((resolve, reject) => {
        client.shell({ term, rows, cols }, (error, stream) =>
          error ? reject(error) : resolve(stream),
        )
      }),
    terminal: ({ rows, cols, command, term = 'xterm-256color' }) =>
      new Promise((resolve, reject) => {
        client.exec(command, { pty: { term, rows, cols, height: 0, width: 0 } }, (error, stream) =>
          error ? reject(error) : resolve(stream),
        )
      }),
    close: () => {
      for (const c of [...all].reverse()) c.end()
    },
    onClose: (listener) => listeners.push(listener),
  }
}

/** One connection per host and user, shared by all channels; closed per host or all at once. */
export class SshPool {
  private readonly sessions = new Map<string, Promise<SshSession>>()

  constructor(private readonly deps: SshDeps) {}

  private static key(conn: SshConnection) {
    return `${conn.user}@${conn.host}:${conn.port}`
  }

  /** `answers` replaces the prompts for this connection only (the one that asked for it). */
  acquire(
    conn: SshConnection,
    answers?: Pick<SshDeps, 'confirmHostKey' | 'askPassphrase'>,
  ): Promise<SshSession> {
    const key = SshPool.key(conn)
    let session = this.sessions.get(key)
    if (!session) {
      session = connect(conn, answers ? { ...this.deps, ...answers } : this.deps)
      this.sessions.set(key, session)
      session.then(
        (s) => s.onClose(() => this.sessions.delete(key)),
        () => this.sessions.delete(key),
      )
    }
    return session
  }

  /** Names of the hosts with an open (or opening) connection. */
  async connected(): Promise<string[]> {
    const names: string[] = []
    for (const session of this.sessions.values()) {
      try {
        names.push((await session).connection.name)
      } catch {
        /* failed connections are dropped from the map */
      }
    }
    return names
  }

  async disconnect(name: string): Promise<void> {
    for (const [key, session] of [...this.sessions]) {
      const s = await session.catch(() => undefined)
      if (s?.connection.name === name) {
        this.sessions.delete(key)
        s.close()
      }
    }
  }

  async disconnectAll(): Promise<void> {
    const all = [...this.sessions.values()]
    this.sessions.clear()
    for (const session of all) (await session.catch(() => undefined))?.close()
  }
}
