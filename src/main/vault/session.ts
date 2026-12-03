import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VAULT_ID_PATTERN } from '@shared/vault'

/**
 * A password for Ansible, handed over without a file or a command line.
 *
 * Ansible asks for a vault password by running a program (`--vault-id <id>@<program>`) and reading
 * its output. That program (resources/ansible/vault-client.py) connects to a Unix socket that the
 * app listens on, in a folder that only this user can enter, and asks for the password of an ID.
 * The socket exists for one run of Ansible and goes away with it. The password only ever travels
 * through the socket: it is in no file, no argument list, no environment variable.
 */

export interface VaultSession {
  /** Arguments for ansible, ansible-playbook and ansible-vault: one `--vault-id` per password. */
  args: string[]
  /** Environment variables the program needs: where the socket is. */
  env: Record<string, string>
  /** Ends the session: stops listening and removes the socket and its folder. */
  close: () => Promise<void>
}

export interface StartSessionOptions {
  /** The program Ansible runs for the password (`vault-client.py`). */
  clientProgram: string
  /** The folder for the socket's folder; the system's temporary folder unless a test says otherwise. */
  tempDir?: string
}

/** How long a connection may take to say which ID it wants. */
const REQUEST_TIMEOUT_MS = 5000

export async function startVaultSession(
  passwords: ReadonlyMap<string, string>,
  options: StartSessionOptions,
): Promise<VaultSession> {
  // A short path: Unix socket paths are limited to about 100 bytes. mkdtemp makes it 0700.
  const folder = await mkdtemp(join(options.tempDir ?? tmpdir(), 'pw-'))
  const socketPath = join(folder, 's')

  const handle = (socket: Socket) => {
    let received = ''
    socket.setTimeout(REQUEST_TIMEOUT_MS, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.on('data', (chunk) => {
      received += chunk.toString('utf8')
      if (received.length > 128) return void socket.destroy()
      const end = received.indexOf('\n')
      if (end === -1) return
      const id = received.slice(0, end)
      const password = VAULT_ID_PATTERN.test(id) ? passwords.get(id) : undefined
      // An unknown ID gets nothing, not an error text: the client then says there is no password.
      socket.end(password ?? '')
    })
  }

  const server: Server = createServer(handle)
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(socketPath, resolve)
    })
  } catch (error) {
    await rm(folder, { recursive: true, force: true })
    throw error
  }

  let closed = false
  return {
    args: [...passwords.keys()].flatMap((id) => ['--vault-id', `${id}@${options.clientProgram}`]),
    env: { PLAYWERK_VAULT_SOCKET: socketPath },
    close: async () => {
      if (closed) return
      closed = true
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(folder, { recursive: true, force: true })
    },
  }
}
