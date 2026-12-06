import { readFile, appendFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import ssh2, {
  type Client as SshClient,
  type ClientChannel,
  type ConnectConfig,
  type HostVerifier,
} from 'ssh2'
import { mergeConnection, type SshConnection } from './connection'
import { knownHostsLine, parseKnownHosts, verifyHostKey, fingerprint } from './known-hosts'

// ssh2 is a CommonJS module: the main process (ESM) takes its parts from the default export.
const { Client, utils } = ssh2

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
  /** A key file needs a passphrase; `retry` when the last one was wrong. Undefined: skip this key. */
  askPassphrase: (
    keyFile: string,
    retry: boolean,
  ) => Promise<{ passphrase: string; remember: boolean } | undefined>
  /** Passphrases the user asked to remember (the system keychain), by key file. */
  passphrases?: {
    get: (keyFile: string) => Promise<string | undefined>
    set: (keyFile: string, passphrase: string) => Promise<void>
    remove: (keyFile: string) => Promise<void>
    /** Whether there is a safe place to keep them (a keychain). */
    available: () => boolean
  }
  /** The agent socket of the login shell (`SSH_AUTH_SOCK`). */
  agentSocket?: string | undefined | (() => Promise<string | undefined>)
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

type AuthConfig = Pick<ConnectConfig, 'agent' | 'privateKey' | 'passphrase' | 'password'>

/** One way to log in; resolves to the ssh2 options, or undefined when it cannot be used. */
type Attempt = () => Promise<AuthConfig | undefined>

const MAX_PASSPHRASE_TRIES = 3

const DEFAULT_IDENTITY_FILES = ['~/.ssh/id_ed25519', '~/.ssh/id_ecdsa', '~/.ssh/id_rsa']

/** The way to log in with a key file; asks for the passphrase only when it is really needed. */
function keyAttempt(file: string, deps: SshDeps): Attempt {
  return async () => {
    const path = expandHome(file)
    let key: Buffer
    try {
      key = await (deps.readKeyFile ?? ((p: string) => readFile(p)))(path)
    } catch {
      return undefined
    }
    const parsed = utils.parseKey(key)
    if (!(parsed instanceof Error)) return { privateKey: key }
    // Anything but "needs a passphrase" is a file ssh2 cannot use.
    if (!/passphrase/i.test(parsed.message)) return undefined

    const stored = await deps.passphrases?.get(path).catch(() => undefined)
    if (stored !== undefined) {
      if (!(utils.parseKey(key, stored) instanceof Error))
        return { privateKey: key, passphrase: stored }
      // The key was changed since: forget the old passphrase and ask.
      await deps.passphrases?.remove(path).catch(() => undefined)
    }
    for (let attempt = 0; attempt < MAX_PASSPHRASE_TRIES; attempt++) {
      const answer = await deps.askPassphrase(path, attempt > 0)
      if (!answer) return undefined
      if (utils.parseKey(key, answer.passphrase) instanceof Error) continue
      if (answer.remember)
        await deps.passphrases?.set(path, answer.passphrase).catch(() => undefined)
      return { privateKey: key, passphrase: answer.passphrase }
    }
    return undefined
  }
}

/** The ways to log in, in the order of OpenSSH: agent, key files, password. */
function authAttempts(conn: SshConnection, deps: SshDeps): Attempt[] {
  const attempts: Attempt[] = []
  attempts.push(async () => {
    const socket =
      typeof deps.agentSocket === 'function' ? await deps.agentSocket() : deps.agentSocket
    return socket ? { agent: socket } : undefined
  })
  // Like OpenSSH: without an explicit key, the default keys in ~/.ssh are tried (missing ones are skipped).
  const files = conn.identityFiles.length > 0 ? conn.identityFiles : DEFAULT_IDENTITY_FILES
  for (const file of files) attempts.push(keyAttempt(file, deps))
  if (conn.password) {
    const password = conn.password
    attempts.push(async () => ({ password }))
  }
  return attempts
}

async function open(conn: SshConnection, deps: SshDeps, via?: SshClient): Promise<SshClient> {
  let last: unknown
  let tried = 0
  for (const attempt of authAttempts(conn, deps)) {
    const auth = await attempt()
    if (!auth) continue
    tried++
    try {
      return await connectOnce(conn, deps, auth, via)
    } catch (error) {
      if (error instanceof SshError && error.code !== 'auth-failed') throw error
      last = error
    }
  }
  if (tried === 0)
    throw new SshError(
      'auth-failed',
      `No way to log in to ${conn.name}: no agent, key or password.`,
    )
  throw last
}

function connectOnce(
  conn: SshConnection,
  deps: SshDeps,
  auth: Pick<ConnectConfig, 'agent' | 'privateKey' | 'passphrase' | 'password'>,
  via?: SshClient,
): Promise<SshClient> {
  return new Promise<SshClient>((resolve, reject) => {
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
  const clients: SshClient[] = []
  let previous: SshClient | undefined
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

function wrap(conn: SshConnection, client: SshClient, all: SshClient[]): SshSession {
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
  /** The hosts of the connections that are open now (not the ones still being made). */
  private readonly open = new Map<string, string>()
  private readonly listeners = new Set<(hosts: string[]) => void>()

  constructor(private readonly deps: SshDeps) {}

  private static key(conn: SshConnection) {
    return `${conn.user}@${conn.host}:${conn.port}`
  }

  /** Called with the hosts that are connected, whenever that changes. Returns a function to stop. */
  onChange(listener: (hosts: string[]) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private changed(): void {
    const hosts = this.hosts()
    for (const listener of this.listeners) listener(hosts)
  }

  private hosts(): string[] {
    return [...new Set(this.open.values())].sort()
  }

  /**
   * Drops a connection from the pool. `only` guards against a late close event of an old
   * connection removing the newer one that took its place.
   */
  private forget(key: string, only?: Promise<SshSession>): void {
    if (only !== undefined && this.sessions.get(key) !== only) return
    this.sessions.delete(key)
    if (this.open.delete(key)) this.changed()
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
        (s) => {
          this.open.set(key, s.connection.name)
          this.changed()
          s.onClose(() => this.forget(key, session))
        },
        () => this.sessions.delete(key),
      )
    }
    return session
  }

  /** Names of the hosts with an open connection. */
  async connected(): Promise<string[]> {
    return this.hosts()
  }

  async disconnect(name: string): Promise<void> {
    for (const [key, session] of [...this.sessions]) {
      if (this.open.get(key) !== name) continue
      const s = await session.catch(() => undefined)
      this.forget(key)
      s?.close()
    }
  }

  async disconnectAll(): Promise<void> {
    const all = [...this.sessions.entries()]
    for (const [key] of all) this.forget(key)
    for (const [, session] of all) (await session.catch(() => undefined))?.close()
  }
}
