import { createEmbedder, type Embedder } from './embedder'
import type { WorkerReply, WorkerRequest } from './protocol'

/*
 * The process that runs the model (an Electron utility process, started by `AiService`): it holds
 * the model in memory and answers requests one after the other. It lives apart from the app so
 * that its memory is given back when it ends, and so that a crash does not take the app with it.
 */

const port = (process as unknown as { parentPort: Electron.ParentPort }).parentPort
let embedder: Embedder | undefined
let queue: Promise<void> = Promise.resolve()

const reply = (message: WorkerReply) => port.postMessage(message)

async function handle(request: WorkerRequest): Promise<void> {
  try {
    if (request.type === 'load') {
      await embedder?.dispose()
      embedder = await createEmbedder(request.dir)
      reply({ id: request.id, ok: true, dimension: embedder.dimension })
      return
    }
    if (!embedder) throw new Error('The model is not loaded.')
    const vectors: Float32Array[] = []
    for (const text of request.texts) vectors.push(await embedder.embed(text))
    reply({ id: request.id, ok: true, vectors })
  } catch (error) {
    reply({ id: request.id, ok: false, error: (error as Error).message })
  }
}

port.on('message', (event) => {
  const request = event.data as WorkerRequest
  queue = queue.then(() => handle(request))
})
