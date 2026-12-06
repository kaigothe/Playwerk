import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Server } from 'ssh2'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { TerminalEvent } from '../../src/shared/terminal'
import { TerminalService } from '../../src/main/ssh/terminal-service'
import { generateKey } from './ssh-keys'

/*
 * The terminal service against an in-process SSH server that behaves like a tiny shell:
 * it echoes what is typed and answers `stty size` with the size of its pty.
 */

const PASSWORD = ['t', 'e', 's', 't', '-', 'pw'].join('')
let dir: string
let server: Server
let port: number
const commands: string[] = []

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'playwerk-term-'))
  const key = (generateKey('ed25519') as unknown as { private: string }).private
  server = new Server({ hostKeys: [key] }, (client) => {
    client.on('error', () => undefined)
    client.on('authentication', (ctx) =>
      ctx.method === 'password' && ctx.password === PASSWORD
        ? ctx.accept()
        : ctx.reject(['password']),
    )
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        let size = { rows: 24, cols: 80 }
        session.on('pty', (acceptPty, _r, info) => {
          size = { rows: info.rows, cols: info.cols }
          acceptPty()
        })
        session.on('window-change', (acceptWindow, _r, info) => {
          size = { rows: info.rows, cols: info.cols }
          acceptWindow?.()
        })
        session.on('exec', (acceptExec, _r, info) => {
          commands.push(info.command)
          const stream = acceptExec()
          stream.write('welcome\r\n')
          let line = ''
          stream.on('data', (chunk: Buffer) => {
            for (const char of chunk.toString('utf8')) {
              if (char === '\n' || char === '\r') {
                if (line === 'stty size') stream.write(`${size.rows} ${size.cols}\r\n`)
                else if (line === 'exit') {
                  stream.exit(0)
                  stream.end()
                } else stream.write(`you typed: ${line}\r\n`)
                line = ''
              } else line += char
            }
          })
        })
      })
    })
  })
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      port = (server.address() as { port: number }).port
      resolve()
    }),
  )
})
afterAll(async () => {
  server.close()
  await rm(dir, { recursive: true, force: true })
})

const service = (vars: Record<string, unknown> | 'vault-locked' = {}) =>
  new TerminalService({
    connectionVars: async () =>
      vars === 'vault-locked'
        ? { status: 'vault-locked' as const }
        : {
            status: 'ok' as const,
            vars: {
              ansible_host: '127.0.0.1',
              ansible_port: port,
              ansible_user: 'u',
              ansible_password: PASSWORD,
              ...vars,
            },
          },
    ssh: { knownHostsFile: join(dir, 'known_hosts'), readSshConfig: async () => '' },
  })

/** Collects events; `until` resolves when the text has been seen in the output. */
function run(svc: TerminalService, cols = 100, rows = 30) {
  const events: TerminalEvent[] = []
  const waiters: { text: string; resolve: () => void }[] = []
  const controller = new AbortController()
  const output = () => events.flatMap((e) => (e.type === 'data' ? [e.data] : [])).join('')
  const emit = (event: TerminalEvent) => {
    events.push(event)
    if (event.type === 'prompt' && event.prompt.kind === 'host-key')
      svc.answer(event.promptId, { accept: true })
    for (const waiter of [...waiters]) {
      if (output().includes(waiter.text)) {
        waiters.splice(waiters.indexOf(waiter), 1)
        waiter.resolve()
      }
    }
  }
  const done = svc.open('web1', undefined, { cols, rows }, emit, controller.signal)
  const until = (text: string) =>
    output().includes(text)
      ? Promise.resolve()
      : new Promise<void>((resolve) => waiters.push({ text, resolve }))
  const id = () => (events.find((e) => e.type === 'ready') as { id: string } | undefined)?.id ?? ''
  return { events, done, until, id, controller }
}

describe('terminal service', () => {
  it('asks about the new host key, opens zsh, passes typing and shows the output', async () => {
    const svc = service()
    const t = run(svc)
    await t.until('welcome')
    expect(t.events.find((e) => e.type === 'prompt')).toMatchObject({
      prompt: { kind: 'host-key', port },
    })
    expect(commands.at(-1)).toContain('exec zsh -l')
    svc.write(t.id(), 'hello\n')
    await t.until('you typed: hello')
    expect(await svc.connected()).toEqual(['web1'])
    svc.write(t.id(), 'exit\n')
    await t.done
    expect(t.events.at(-1)).toEqual({ type: 'closed' })
    await svc.disconnect()
  })

  it('tells the server the size, also after a resize', async () => {
    const svc = service()
    const t = run(svc, 120, 40)
    await t.until('welcome')
    svc.write(t.id(), 'stty size\n')
    await t.until('40 120')
    svc.resize(t.id(), 90, 25)
    svc.write(t.id(), 'stty size\n')
    await t.until('25 90')
    t.controller.abort()
    await t.done
    await svc.disconnect()
  })

  it('shares the connection between terminals and disconnects per server', async () => {
    const svc = service()
    const a = run(svc)
    await a.until('welcome')
    const b = run(svc)
    await b.until('welcome')
    expect(await svc.connected()).toEqual(['web1'])
    await svc.disconnect('web1')
    await Promise.all([a.done, b.done])
    expect(await svc.connected()).toEqual([])
  })

  it('reports a locked vault and a wrong password with a code', async () => {
    const locked = run(service('vault-locked'))
    await locked.done
    expect(locked.events.at(-1)).toMatchObject({ type: 'error', code: 'vault-locked' })
    const wrong = run(service({ ansible_password: 'nope' }))
    await wrong.done
    expect(wrong.events.at(-1)).toMatchObject({ type: 'error', code: 'auth-failed' })
  })

  it('describes the connection without the password', async () => {
    const result = await service().connection('web1')
    expect(result).toMatchObject({
      status: 'ok',
      connection: {
        host: '127.0.0.1',
        port,
        user: 'u',
        hasPassword: true,
        origin: { host: 'inventory' },
      },
    })
    expect(JSON.stringify(result)).not.toContain(PASSWORD)
  })
})
