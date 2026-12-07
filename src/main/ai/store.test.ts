import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, stat, writeFile, mkdir } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ModelManifest } from './model'
import { ModelError, ModelStore } from './store'

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')

interface Served {
  manifest: ModelManifest
  requests: Array<{ path: string; range: string | undefined }>
  contents: Record<string, Buffer>
  /** Stop the connection after this many bytes (to simulate a break). */
  cutAfter?: number | undefined
  ignoreRange?: boolean
  server: Server
}

const servers: Server[] = []
afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})

async function serve(): Promise<Served> {
  const contents: Record<string, Buffer> = {
    'onnx/model.onnx': randomBytes(300_000),
    'tokenizer.json': randomBytes(40_000),
  }
  const served: Partial<Served> = { requests: [], contents }
  const server = createServer((request, response) => {
    const path = (request.url ?? '').replace(/^\//, '')
    const body = contents[path]
    served.requests!.push({ path, range: request.headers.range })
    if (!body) {
      response.writeHead(404).end()
      return
    }
    let start = 0
    const match = /^bytes=(\d+)-/.exec(request.headers.range ?? '')
    if (match && !served.ignoreRange) start = Number(match[1])
    if (start >= body.length) {
      response.writeHead(416).end()
      return
    }
    const slice = body.subarray(start)
    response.writeHead(start > 0 ? 206 : 200, { 'content-length': slice.length })
    if (served.cutAfter !== undefined) {
      response.write(slice.subarray(0, served.cutAfter))
      // Break the connection in the middle of the body.
      setTimeout(() => response.destroy(), 20)
      return
    }
    response.end(slice)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  const port = (server.address() as { port: number }).port
  served.server = server
  served.manifest = {
    id: 'test',
    baseUrl: `http://127.0.0.1:${port}`,
    license: 'MIT',
    dimension: 4,
    files: Object.entries(contents).map(([path, data]) => ({
      path,
      bytes: data.length,
      sha256: sha(data),
    })),
  }
  return served as Served
}

async function store(served: Served) {
  const dir = join(await mkdtemp(join(tmpdir(), 'playwerk-model-')), 'model')
  return { dir, store: new ModelStore(dir, served.manifest) }
}

describe('the model download', () => {
  it('fetches all files, reports the progress and ends with a model that is ready', async () => {
    const served = await serve()
    const { dir, store: models } = await store(served)
    expect((await models.state()).state).toBe('absent')
    const seen: number[] = []
    await models.download((progress) => seen.push(progress.doneBytes))
    expect(await models.state()).toMatchObject({ state: 'ready', doneBytes: 340_000 })
    expect(await readFile(join(dir, 'tokenizer.json'))).toEqual(served.contents['tokenizer.json'])
    expect(seen.at(-1)).toBe(340_000)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
    // Nothing unfinished is left behind.
    await expect(stat(join(dir, 'onnx/model.onnx.part'))).rejects.toThrow()
  })

  it('does not fetch again what is there', async () => {
    const served = await serve()
    const { store: models } = await store(served)
    await models.download(() => undefined)
    served.requests.length = 0
    await models.download(() => undefined)
    expect(served.requests).toEqual([])
  })

  it('goes on where an unfinished file ended', async () => {
    const served = await serve()
    const { dir, store: models } = await store(served)
    const model = served.contents['onnx/model.onnx']!
    await mkdir(join(dir, 'onnx'), { recursive: true })
    await writeFile(join(dir, 'onnx/model.onnx.part'), model.subarray(0, 120_000))
    expect((await models.state()).state).toBe('partial')
    await models.download(() => undefined)
    const asked = served.requests.find((request) => request.path === 'onnx/model.onnx')!
    expect(asked.range).toBe('bytes=120000-')
    expect(await readFile(join(dir, 'onnx/model.onnx'))).toEqual(model)
  })

  it('goes on after a break of the connection, keeping what arrived', async () => {
    const served = await serve()
    const { dir, store: models } = await store(served)
    served.cutAfter = 100_000
    await expect(models.download(() => undefined)).rejects.toBeInstanceOf(ModelError)
    expect((await stat(join(dir, 'onnx/model.onnx.part'))).size).toBeGreaterThan(0)
    served.cutAfter = undefined
    await models.download(() => undefined)
    expect((await models.state()).state).toBe('ready')
  })

  it('starts the file again when the server ignores the range', async () => {
    const served = await serve()
    const { dir, store: models } = await store(served)
    await mkdir(join(dir, 'onnx'), { recursive: true })
    await writeFile(
      join(dir, 'onnx/model.onnx.part'),
      served.contents['onnx/model.onnx']!.subarray(0, 50_000),
    )
    served.ignoreRange = true
    await models.download(() => undefined)
    expect(await readFile(join(dir, 'onnx/model.onnx'))).toEqual(served.contents['onnx/model.onnx'])
  })

  it('refuses a file with the wrong checksum, throws it away and never gives it its name', async () => {
    const served = await serve()
    const { dir, store: models } = await store(served)
    // The server has something else than the manifest says.
    served.contents['tokenizer.json'] = randomBytes(40_000)
    await expect(models.download(() => undefined)).rejects.toMatchObject({ code: 'checksum' })
    await expect(stat(join(dir, 'tokenizer.json'))).rejects.toThrow()
    await expect(stat(join(dir, 'tokenizer.json.part'))).rejects.toThrow()
    expect((await models.state()).state).not.toBe('ready')
  })

  it('stops when asked to, and the next try continues', async () => {
    const served = await serve()
    const { store: models } = await store(served)
    const controller = new AbortController()
    await expect(
      models.download((progress) => {
        if (progress.doneBytes > 0) controller.abort()
      }, controller.signal),
    ).rejects.toMatchObject({ code: 'aborted' })
    expect((await models.state()).state).not.toBe('ready')
    await models.download(() => undefined)
    expect((await models.state()).state).toBe('ready')
  })

  it('reports a server that says no, and a server that is not there', async () => {
    const served = await serve()
    const { store: models } = await store(served)
    delete served.contents['tokenizer.json']
    await expect(models.download(() => undefined)).rejects.toMatchObject({ code: 'http' })
    const gone = new ModelStore(join(tmpdir(), 'playwerk-model-gone'), {
      ...served.manifest,
      baseUrl: 'http://127.0.0.1:1',
    })
    await expect(gone.download(() => undefined)).rejects.toMatchObject({ code: 'network' })
  })

  it('removes the model with what is left of a download', async () => {
    const served = await serve()
    const { dir, store: models } = await store(served)
    await models.download(() => undefined)
    await models.remove()
    await expect(stat(dir)).rejects.toThrow()
    expect((await models.state()).state).toBe('absent')
  })
})
