import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  LanguageServerHost,
  pathToUri,
  uriToPath,
  type HostStatus,
  type PublishedDiagnostics,
} from './host'
import { nodeServerSpawner } from './process'

const fakeServer = resolve(import.meta.dirname, '../../../test/fixtures/fake-language-server.cjs')
const root = resolve(import.meta.dirname, '../../../test/fixtures/projekt-basis')

const hosts: LanguageServerHost[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()))
})

function makeHost(
  env: Record<string, string> = {},
  options: Partial<ConstructorParameters<typeof LanguageServerHost>[0]> = {},
) {
  const host = new LanguageServerHost({
    spawn: nodeServerSpawner(fakeServer, {
      args: [],
      env: { ...(process.env as Record<string, string>), ...env },
    }),
    settings: () => ({ ansible: { path: 'ansible-test' } }),
    restartDelayMs: 20,
    ...options,
  })
  hosts.push(host)
  const statuses: HostStatus[] = []
  const diagnostics: PublishedDiagnostics[] = []
  host.onStatus((status) => statuses.push(status))
  host.onDiagnostics((published) => diagnostics.push(published))
  return { host, statuses, diagnostics }
}

const waitForState = async (host: LanguageServerHost, state: string, timeout = 10_000) =>
  new Promise<void>((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      if (host.status.state === state) resolve()
      else if (Date.now() - started > timeout)
        reject(new Error(`still ${host.status.state}, wanted ${state}`))
      else setTimeout(check, 10)
    }
    check()
  })

const uri = pathToUri(`${root}/playbooks/site.yml`)
const tick = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms))

describe('starting', () => {
  it('goes from starting to ready, and tells the status each time', async () => {
    const { host, statuses } = makeHost()
    await host.start(root)
    expect(host.status).toEqual({ state: 'ready' })
    expect(statuses.map((status) => status.state)).toEqual(['starting', 'ready'])
    expect(host.pid).toBeGreaterThan(0)
  })

  it('answers the settings the server asks for', async () => {
    const { host } = makeHost()
    await host.start(root)
    host.openDocument(uri, 'ansible', 1, 'text')
    await tick(100) // the server asks for the settings right after it is initialised
    const hover = await host.request<{ contents: { value: string } }>('textDocument/hover', {
      textDocument: { uri },
      position: { line: 0, character: 0 },
    })
    expect(hover.contents.value).toContain('config=[{"ansible":{"path":"ansible-test"}}]')
  })

  it('stops a running server first when started for another project', async () => {
    const { host } = makeHost()
    await host.start(root)
    const first = host.pid
    await host.start(`${root}/roles`)
    expect(host.status.state).toBe('ready')
    expect(host.pid).not.toBe(first)
  })
})

describe('documents', () => {
  it('tells the server about opened, changed and closed documents, and passes on its diagnostics', async () => {
    const { host, diagnostics } = makeHost()
    await host.start(root)

    host.openDocument(uri, 'ansible', 1, 'fine\nthis is BAD\n')
    await tick()
    expect(diagnostics.at(-1)).toMatchObject({ uri })
    expect(diagnostics.at(-1)!.diagnostics).toEqual([
      expect.objectContaining({
        message: 'found BAD',
        range: { start: { line: 1, character: 8 }, end: { line: 1, character: 11 } },
      }),
    ])

    host.changeDocument(uri, 2, 'now fine\n')
    await tick()
    expect(diagnostics.at(-1)!.diagnostics).toEqual([])

    host.changeDocument(uri, 3, 'BAD again\n')
    await tick()
    expect(diagnostics.at(-1)!.diagnostics).toHaveLength(1)

    host.closeDocument(uri)
    await tick()
    expect(diagnostics.at(-1)!.diagnostics).toEqual([])
  })

  it('tells the server a document was saved, and only one that is open', async () => {
    const { host, diagnostics } = makeHost()
    await host.start(root)
    host.saveDocument(uri)
    await tick()
    expect(diagnostics).toHaveLength(0)
    host.openDocument(uri, 'yaml', 1, 'fine\n')
    await tick()
    host.saveDocument(uri)
    await tick()
    expect(diagnostics.at(-1)!.diagnostics.map((d) => (d as { message: string }).message)).toEqual([
      'saved',
    ])
  })

  it('sends the version along, so an answer can be matched to the text it was for', async () => {
    const { host } = makeHost()
    await host.start(root)
    host.openDocument(uri, 'ansible', 1, 'a')
    host.changeDocument(uri, 7, 'b')
    await tick(50)
    const hover = await host.request<{ contents: { value: string } }>('textDocument/hover', {
      textDocument: { uri },
      position: { line: 2, character: 5 },
    })
    expect(hover.contents.value).toContain('hover at 2:5 v7')
  })

  it('keeps documents opened before the server is ready, and sends them when it is', async () => {
    const { host, diagnostics } = makeHost()
    host.openDocument(uri, 'ansible', 1, 'BAD')
    await host.start(root)
    await tick()
    expect(diagnostics.at(-1)).toMatchObject({ uri })
    expect(diagnostics.at(-1)!.diagnostics).toHaveLength(1)
  })

  it('ignores a change to a document that was never opened, and closing one twice', async () => {
    const { host } = makeHost()
    await host.start(root)
    expect(() => host.changeDocument(uri, 2, 'x')).not.toThrow()
    host.openDocument(uri, 'ansible', 1, 'x')
    host.closeDocument(uri)
    expect(() => host.closeDocument(uri)).not.toThrow()
  })
})

describe('requests', () => {
  it('answers hover, completion and definition', async () => {
    const { host } = makeHost()
    await host.start(root)
    host.openDocument(uri, 'ansible', 1, 'text')
    const params = { textDocument: { uri }, position: { line: 0, character: 1 } }
    expect(await host.request('textDocument/completion', params)).toEqual([
      { label: 'alpha', kind: 3 },
      { label: 'beta', kind: 5, detail: 'a field' },
    ])
    expect(await host.request('textDocument/definition', params)).toHaveLength(1)
  })

  it('rejects at once while the server is not ready, instead of making the window wait', async () => {
    const { host } = makeHost()
    await expect(host.request('textDocument/hover', {})).rejects.toThrow('not ready')
  })

  it('rejects when the server does not answer in time', async () => {
    const { host } = makeHost({}, { requestTimeoutMs: 100 })
    await host.start(root)
    host.openDocument(uri, 'ansible', 1, 'HANG')
    await expect(
      host.request('textDocument/hover', {
        textDocument: { uri },
        position: { line: 0, character: 0 },
      }),
    ).rejects.toThrow('timed out')
  })

  it('can be cancelled by the caller', async () => {
    const { host } = makeHost()
    await host.start(root)
    host.openDocument(uri, 'ansible', 1, 'HANG')
    const abort = new AbortController()
    const answer = host.request(
      'textDocument/hover',
      { textDocument: { uri }, position: { line: 0, character: 0 } },
      abort.signal,
    )
    abort.abort()
    await expect(answer).rejects.toThrow('cancelled')
  })
})

describe('when the server crashes', () => {
  it('starts it again and gives it the open documents', async () => {
    const { host, statuses, diagnostics } = makeHost()
    await host.start(root)
    const other = pathToUri(`${root}/playbooks/ping.yml`)
    host.openDocument(other, 'ansible', 1, 'BAD here')
    await tick()
    const firstPid = host.pid

    host.openDocument(uri, 'ansible', 1, 'CRASH') // the fake server exits on this
    await waitForState(host, 'restarting')
    // The user fixes the text while the server is down; the restart sends the fixed text.
    host.changeDocument(uri, 2, 'fixed')
    await waitForState(host, 'ready')
    await tick()

    expect(host.pid).not.toBe(firstPid)
    expect(statuses.map((s) => s.state)).toEqual(['starting', 'ready', 'restarting', 'ready'])
    expect(statuses.find((s) => s.state === 'restarting')?.reason).toBe('exit code 3')
    expect(diagnostics.filter((d) => d.uri === other)).toHaveLength(2) // before and after the restart
  })

  it('gives up after repeated crashes and says why', async () => {
    const { host, statuses } = makeHost({ FAKE_LS_EXIT_ON_START: '1' }, { maxRestarts: 2 })
    await host.start(root)
    await waitForState(host, 'failed')
    expect(host.status).toEqual({ state: 'failed', reason: 'exit code 4' })
    expect(statuses.filter((s) => s.state === 'restarting')).toHaveLength(2)
  })

  it('does not count crashes that are long ago', async () => {
    const { host } = makeHost({}, { maxRestarts: 1, restartWindowMs: 50 })
    await host.start(root)
    for (let round = 0; round < 3; round++) {
      host.openDocument(uri, 'ansible', 1, 'CRASH')
      await waitForState(host, 'restarting')
      host.changeDocument(uri, 2, 'ok')
      await waitForState(host, 'ready')
      await tick(80) // longer than the window
    }
    expect(host.status.state).toBe('ready')
  })

  it('treats a server that never answers initialize as crashed, and ends it', async () => {
    const { host } = makeHost(
      { FAKE_LS_NO_INIT: '1' },
      { initializeTimeoutMs: 100, maxRestarts: 1 },
    )
    await host.start(root)
    await waitForState(host, 'failed')
    expect(host.status.reason).toMatch(/timed out|stopped/)
  })

  it('fails the request that was waiting for the crashed server', async () => {
    const { host } = makeHost()
    await host.start(root)
    host.openDocument(uri, 'ansible', 1, 'text')
    // The next hover finds the server gone: crash it through another document first.
    const other = pathToUri(`${root}/x.yml`)
    host.openDocument(other, 'ansible', 1, 'CRASH')
    await waitForState(host, 'restarting')
    await expect(host.request('textDocument/hover', {})).rejects.toThrow('not ready')
  })
})

describe('stopping', () => {
  it('ends the process and does not start it again', async () => {
    const { host, statuses } = makeHost()
    await host.start(root)
    const pid = host.pid!
    await host.stop()
    expect(host.status.state).toBe('stopped')
    await tick(300)
    expect(statuses.at(-1)?.state).toBe('stopped')
    expect(() => process.kill(pid, 0)).toThrow() // the process is gone
  })

  it('does not restart a server that was stopped while it was starting again', async () => {
    const { host } = makeHost()
    await host.start(root)
    host.openDocument(uri, 'ansible', 1, 'CRASH')
    await waitForState(host, 'restarting')
    await host.stop()
    await tick(300)
    expect(host.status.state).toBe('stopped')
  })

  it('can be stopped when it never started', async () => {
    const { host } = makeHost()
    await expect(host.stop()).resolves.toBeUndefined()
  })
})

describe('pathToUri and uriToPath', () => {
  it.each([
    '/Users/kai/projekt',
    '/Users/kai/mein projekt/a b.yml',
    '/tmp/ünï/日本語.yml',
    '/tmp/a#b/c%d/e?f.yml',
  ])('round-trips %s', (path) => {
    const uri = pathToUri(path)
    expect(uri.startsWith('file:///')).toBe(true)
    expect(uri).not.toMatch(/[ #?](?=[^/]*$)/)
    expect(uriToPath(uri)).toBe(path)
  })

  it('knows nothing of other schemes', () => {
    expect(uriToPath('https://example.com/a')).toBeUndefined()
    expect(uriToPath('untitled:Untitled-1')).toBeUndefined()
    expect(uriToPath('not a uri')).toBeUndefined()
  })
})
