import { createWriteStream, type WriteStream } from 'node:fs'
import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join, relative, isAbsolute } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { MAX_RETENTION_DAYS, type RecordingInfo, type RecordingReadResult } from '@shared/recording'

const MAX_READ_BYTES = 50 * 1024 * 1024

export interface RecordingDeps {
  db: () => DatabaseSync
  /** Folder for the files (in the app data, never in a project). */
  dir: () => string
  /** The key of the open project (see `projectKey`), or undefined without one. */
  project: () => Promise<string | undefined>
  retentionDays: () => Promise<number>
  now?: () => number
}

/** What the terminal feeds into a recording. */
export interface Recorder {
  output(data: string): void
  resize(cols: number, rows: number): void
  stop(): Promise<void>
}

const safeName = (host: string) => host.replace(/[^A-Za-z0-9._-]/g, '_')
const stamp = (ms: number) =>
  new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')

export class RecordingService {
  constructor(private readonly deps: RecordingDeps) {}

  private now() {
    return this.deps.now?.() ?? Date.now()
  }

  /** Starts a recording of a session (asciicast v2: a header line, then one JSON event per line). */
  async start(
    host: string,
    size: { cols: number; rows: number },
    env: Record<string, string> = { TERM: 'xterm-256color' },
  ): Promise<Recorder | undefined> {
    const project = await this.deps.project()
    if (!project) return undefined
    const started = this.now()
    const file = join(
      project,
      `${safeName(host)}-${stamp(started)}-${Math.floor(Math.random() * 1e4)}.cast`,
    )
    const path = join(this.deps.dir(), file)
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const stream: WriteStream = createWriteStream(path, { flags: 'a', mode: 0o600 })
    const header = `${JSON.stringify({ version: 2, width: size.cols, height: size.rows, timestamp: Math.floor(started / 1000), title: host, env })}\n`
    stream.write(header)
    const db = this.deps.db()
    const id = Number(
      db
        .prepare('INSERT INTO recordings (project, host, started, file, bytes) VALUES (?,?,?,?,0)')
        .run(project, host, started, file).lastInsertRowid,
    )
    let bytes = Buffer.byteLength(header)
    const at = () => ((this.now() - started) / 1000).toFixed(6)
    const write = (kind: 'o' | 'r', data: string) => {
      const line = `${JSON.stringify([Number(at()), kind, data])}\n`
      bytes += Buffer.byteLength(line)
      stream.write(line)
    }
    return {
      output: (data) => write('o', data),
      resize: (cols, rows) => write('r', `${cols}x${rows}`),
      stop: async () => {
        await new Promise<void>((resolve) => stream.end(resolve))
        db.prepare('UPDATE recordings SET bytes = ?, duration = ? WHERE id = ?').run(
          bytes,
          (this.now() - started) / 1000,
          id,
        )
      },
    }
  }

  async list(host?: string): Promise<RecordingInfo[]> {
    const project = await this.deps.project()
    if (!project) return []
    const rows = (
      host === undefined
        ? this.deps
            .db()
            .prepare(
              'SELECT id, host, started, duration, bytes FROM recordings WHERE project = ? ORDER BY started DESC',
            )
            .all(project)
        : this.deps
            .db()
            .prepare(
              'SELECT id, host, started, duration, bytes FROM recordings WHERE project = ? AND host = ? ORDER BY started DESC',
            )
            .all(project, host)
    ) as { id: number; host: string; started: number; duration: number | null; bytes: number }[]
    return rows.map((row) => ({
      id: row.id,
      host: row.host,
      started: row.started,
      bytes: row.bytes,
      ...(row.duration !== null && { duration: row.duration }),
    }))
  }

  private async row(id: number) {
    const project = await this.deps.project()
    if (!project) return undefined
    const row = this.deps
      .db()
      .prepare('SELECT host, file FROM recordings WHERE id = ? AND project = ?')
      .get(id, project) as { host: string; file: string } | undefined
    if (!row) return undefined
    // The path comes from our own table, but is checked once more before it is opened.
    const path = join(this.deps.dir(), row.file)
    const rel = relative(this.deps.dir(), path)
    if (rel.startsWith('..') || isAbsolute(rel)) return undefined
    return { host: row.host, path }
  }

  async read(id: number): Promise<RecordingReadResult> {
    const row = await this.row(id)
    if (!row) return { status: 'gone' }
    const info = await stat(row.path).catch(() => undefined)
    if (!info) return { status: 'gone' }
    if (info.size > MAX_READ_BYTES) return { status: 'too-large', bytes: info.size }
    return { status: 'ok', text: await readFile(row.path, 'utf8'), host: row.host }
  }

  async remove(id: number): Promise<void> {
    const row = await this.row(id)
    if (!row) return
    await rm(row.path, { force: true })
    this.deps.db().prepare('DELETE FROM recordings WHERE id = ?').run(id)
  }

  /** Copies a recording to `destination`; false when it is gone. */
  async exportTo(id: number, destination: string): Promise<boolean> {
    const row = await this.row(id)
    if (!row || !(await stat(row.path).catch(() => undefined))) return false
    await copyFile(row.path, destination)
    return true
  }

  /** Deletes the recordings older than the retention time (all projects). Returns how many. */
  async cleanup(): Promise<number> {
    const days = Math.min(Math.max(await this.deps.retentionDays(), 1), MAX_RETENTION_DAYS)
    const cutoff = this.now() - days * 86_400_000
    const db = this.deps.db()
    const old = db.prepare('SELECT id, file FROM recordings WHERE started < ?').all(cutoff) as {
      id: number
      file: string
    }[]
    for (const row of old) {
      await rm(join(this.deps.dir(), row.file), { force: true })
      db.prepare('DELETE FROM recordings WHERE id = ?').run(row.id)
    }
    return old.length
  }
}
