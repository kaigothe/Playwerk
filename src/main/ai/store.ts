import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { totalBytes, type ModelFile, type ModelManifest } from './model'

/*
 * The files of the model on disk, and the download of them: with progress, continued after a
 * break (the unfinished file is kept as `<name>.part` and asked for from where it ended), and
 * checked against the SHA-256 of the manifest before it gets its real name. A file under its
 * real name is therefore a good one.
 */

export type ModelErrorCode = 'network' | 'http' | 'checksum' | 'size' | 'disk' | 'aborted'

export class ModelError extends Error {
  constructor(
    readonly code: ModelErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ModelError'
  }
}

export interface DownloadProgress {
  doneBytes: number
  totalBytes: number
  /** The file being fetched. */
  file: string
}

export type ModelState =
  | { state: 'absent'; doneBytes: 0; totalBytes: number }
  | { state: 'partial'; doneBytes: number; totalBytes: number }
  | { state: 'ready'; doneBytes: number; totalBytes: number }

const sizeOf = async (path: string): Promise<number | undefined> => {
  try {
    const info = await stat(path)
    return info.isFile() ? info.size : undefined
  } catch {
    return undefined
  }
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

export class ModelStore {
  /** The folder is asked for when it is used: the app's data folder is set after this object is made. */
  private readonly where: () => string

  constructor(
    dir: string | (() => string),
    readonly manifest: ModelManifest,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.where = typeof dir === 'function' ? dir : () => dir
  }

  get dir(): string {
    return this.where()
  }

  /** Where a file of the model is (it exists only when the model is ready). */
  pathOf(file: string): string {
    return join(this.dir, file)
  }

  async state(): Promise<ModelState> {
    const total = totalBytes(this.manifest)
    let done = 0
    let complete = 0
    for (const file of this.manifest.files) {
      const final = await sizeOf(this.pathOf(file.path))
      if (final === file.bytes) {
        done += file.bytes
        complete++
      } else done += Math.min((await sizeOf(`${this.pathOf(file.path)}.part`)) ?? 0, file.bytes)
    }
    if (complete === this.manifest.files.length)
      return { state: 'ready', doneBytes: total, totalBytes: total }
    return done === 0
      ? { state: 'absent', doneBytes: 0, totalBytes: total }
      : { state: 'partial', doneBytes: done, totalBytes: total }
  }

  async isReady(): Promise<boolean> {
    return (await this.state()).state === 'ready'
  }

  /** Fetches what is missing. A file that is there already is not fetched again. */
  async download(
    onProgress: (progress: DownloadProgress) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const total = totalBytes(this.manifest)
    let before = 0
    for (const file of this.manifest.files) {
      if ((await sizeOf(this.pathOf(file.path))) === file.bytes) {
        before += file.bytes
        onProgress({ doneBytes: before, totalBytes: total, file: file.path })
        continue
      }
      await this.fetchFile(file, before, total, onProgress, signal)
      before += file.bytes
    }
  }

  private async fetchFile(
    file: ModelFile,
    before: number,
    total: number,
    onProgress: (progress: DownloadProgress) => void,
    signal: AbortSignal | undefined,
    retry = true,
  ): Promise<void> {
    const final = this.pathOf(file.path)
    const part = `${final}.part`
    try {
      await mkdir(dirname(final), { recursive: true })
    } catch (error) {
      throw new ModelError('disk', (error as Error).message)
    }
    let have = (await sizeOf(part)) ?? 0
    if (have > file.bytes) {
      await rm(part, { force: true })
      have = 0
    }
    if (have < file.bytes) {
      let response: Response
      try {
        response = await this.fetchImpl(`${this.manifest.baseUrl}/${file.path}`, {
          ...(signal && { signal }),
          headers: have > 0 ? { Range: `bytes=${have}-` } : {},
        })
      } catch (error) {
        if (signal?.aborted) throw new ModelError('aborted', 'The download was stopped.')
        throw new ModelError('network', (error as Error).message)
      }
      if (response.status === 416 && retry) {
        // The server does not agree with what we have: start the file again.
        await rm(part, { force: true })
        return this.fetchFile(file, before, total, onProgress, signal, false)
      }
      if (!response.ok || !response.body)
        throw new ModelError('http', `The server answered ${response.status} for ${file.path}.`)
      // 200 instead of 206: the server ignored the range and sends the whole file.
      if (response.status === 200) have = 0
      const handle = await open(part, have === 0 ? 'w' : 'a').catch((error: Error) => {
        throw new ModelError('disk', error.message)
      })
      let written = have
      let last = 0
      try {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          await handle.write(chunk)
          written += chunk.byteLength
          const now = Date.now()
          if (now - last >= 100) {
            last = now
            onProgress({
              doneBytes: before + Math.min(written, file.bytes),
              totalBytes: total,
              file: file.path,
            })
          }
        }
      } catch (error) {
        if (signal?.aborted) throw new ModelError('aborted', 'The download was stopped.')
        if (error instanceof ModelError) throw error
        throw new ModelError('network', (error as Error).message)
      } finally {
        await handle.close()
      }
    }
    // Checked before it gets its name: a wrong file is thrown away, the next try starts again.
    const size = (await sizeOf(part)) ?? 0
    if (size !== file.bytes) {
      await rm(part, { force: true })
      throw new ModelError('size', `${file.path} has ${size} bytes, expected ${file.bytes}.`)
    }
    if ((await sha256Of(part)) !== file.sha256) {
      await rm(part, { force: true })
      throw new ModelError('checksum', `${file.path} does not have the expected checksum.`)
    }
    await rename(part, final)
    onProgress({ doneBytes: before + file.bytes, totalBytes: total, file: file.path })
  }

  /** Deletes the model and what is left of an unfinished download. */
  async remove(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true })
  }
}
