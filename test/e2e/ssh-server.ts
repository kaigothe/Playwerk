import ssh2 from 'ssh2'
import { generateKey } from './ssh-keys'

/*
 * A small SSH server for the E2E tests: it stands in for a machine. A shell that echoes what is
 * typed, and a canned answer of a Debian server for the system sample. Password login (and a key
 * when given).
 */

const { Server } = ssh2

export const SAMPLE = [
  '##playwerk:uname',
  'Linux 6.12.43-amd64',
  '##playwerk:loadavg',
  '0.52 0.40 0.31 2/231 4567',
  '##playwerk:meminfo',
  'MemTotal: 4194304 kB',
  'MemAvailable: 2097152 kB',
  'SwapTotal: 1048576 kB',
  'SwapFree: 1048576 kB',
  '##playwerk:uptime',
  '302512.33 598871.10',
  '##playwerk:nproc',
  '4',
  '##playwerk:df',
  'Filesystem 1024-blocks Used Available Capacity Mounted on',
  '/dev/vda1 10485760 5242880 5242880 50% /',
  '',
].join('\n')

export const PASSWORD = ['t', 'e', 's', 't', '-', 'pw'].join('')

export function startShellServer(
  loginKey?: Buffer,
): Promise<{ server: InstanceType<typeof Server>; port: number }> {
  const key = (generateKey('ed25519') as unknown as { private: string }).private
  const server = new Server({ hostKeys: [key] }, (client) => {
    client.on('error', () => undefined)
    client.on('authentication', (ctx) =>
      ctx.method === 'password' && ctx.password === PASSWORD
        ? ctx.accept()
        : ctx.method === 'publickey' && loginKey && ctx.key.data.equals(loginKey)
          ? ctx.accept()
          : ctx.reject(['password', 'publickey']),
    )
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (acceptPty) => acceptPty())
        session.on('window-change', (acceptWindow) => acceptWindow?.())
        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec()
          if (info.command.includes('##playwerk:')) {
            // The system sample: a canned answer of a small Debian server.
            stream.write(SAMPLE)
            stream.exit(0)
            stream.end()
            return
          }
          stream.write('welcome to the test server\r\n')
          let line = ''
          stream.on('data', (chunk: Buffer) => {
            for (const char of chunk.toString('utf8')) {
              if (char === '\r' || char === '\n') {
                stream.write(`\r\nyou typed: ${line}\r\n`)
                line = ''
              } else {
                line += char
                stream.write(char)
              }
            }
          })
        })
      })
    })
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: (server.address() as { port: number }).port }),
    ),
  )
}
