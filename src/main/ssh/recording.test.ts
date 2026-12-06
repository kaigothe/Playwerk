import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseCast } from '@shared/recording'
import { openDatabase } from '../db/database'
import { RecordingService } from './recording'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup(project: string | null = 'p1', retention = 90) {
  const dir = mkdtempSync(join(tmpdir(), 'playwerk-rec-'))
  dirs.push(dir)
  const { db } = openDatabase(':memory:')
  let now = 1_700_000_000_000
  let current: string | undefined = project ?? undefined
  const service = new RecordingService({
    db: () => db,
    dir: () => dir,
    project: async () => current,
    retentionDays: async () => retention,
    now: () => now,
  })
  return {
    service,
    dir,
    db,
    advance: (ms: number) => (now += ms),
    switchProject: (key: string | undefined) => (current = key),
  }
}

describe('recordings', () => {
  it('writes a valid asciicast v2 file: header, then timed output and resize events', async () => {
    const { service, dir, advance } = setup()
    const recorder = (await service.start('web1', { cols: 100, rows: 30 }))!
    advance(500)
    recorder.output('hello\r\n')
    advance(1500)
    recorder.resize(80, 24)
    recorder.output('düsseldorf ✓')
    await recorder.stop()

    const [info] = await service.list()
    const read = await service.read(info!.id)
    expect(read).toMatchObject({ status: 'ok', host: 'web1' })
    const text = read.status === 'ok' ? read.text : ''
    const header = JSON.parse(text.split('\n')[0]!) as Record<string, unknown>
    expect(header).toMatchObject({ version: 2, width: 100, height: 30, timestamp: 1_700_000_000 })
    const cast = parseCast(text)!
    expect(cast.events).toEqual([
      { at: 0.5, kind: 'o', data: 'hello\r\n' },
      { at: 2, kind: 'r', data: '80x24' },
      { at: 2, kind: 'o', data: 'düsseldorf ✓' },
    ])
    expect(info).toMatchObject({ host: 'web1', duration: 2, bytes: Buffer.byteLength(text) })
    // The files are in the app data folder given to the service, in a folder per project.
    expect(existsSync(join(dir, 'p1'))).toBe(true)
  })

  it('lists per server and per project, and deletes the file with the entry', async () => {
    const { service, switchProject } = setup()
    for (const host of ['a', 'b']) await (await service.start(host, { cols: 80, rows: 24 }))!.stop()
    expect((await service.list()).map((r) => r.host).sort()).toEqual(['a', 'b'])
    expect((await service.list('a')).map((r) => r.host)).toEqual(['a'])
    const [first] = await service.list('a')
    switchProject('other')
    expect(await service.list()).toEqual([])
    expect(await service.read(first!.id)).toEqual({ status: 'gone' })
    switchProject('p1')
    await service.remove(first!.id)
    expect(await service.list('a')).toEqual([])
    expect(await service.read(first!.id)).toEqual({ status: 'gone' })
  })

  it('removes recordings after the retention time, in every project', async () => {
    const { service, advance, switchProject } = setup('p1', 30)
    await (await service.start('old', { cols: 80, rows: 24 }))!.stop()
    advance(29 * 86_400_000)
    switchProject('p2')
    await (await service.start('newer', { cols: 80, rows: 24 }))!.stop()
    advance(2 * 86_400_000)
    expect(await service.cleanup()).toBe(1)
    expect((await service.list()).map((r) => r.host)).toEqual(['newer'])
  })

  it('records nothing without a project', async () => {
    expect(await setup(null).service.start('x', { cols: 80, rows: 24 })).toBeUndefined()
  })

  it('does not accept a file name that leaves the folder', async () => {
    const { service, db } = setup()
    db.prepare(
      'INSERT INTO recordings (project, host, started, file, bytes) VALUES (?,?,?,?,0)',
    ).run('p1', 'evil', 1, '../../etc/passwd')
    const [row] = await service.list('evil')
    expect(await service.read(row!.id)).toEqual({ status: 'gone' })
  })

  it('parseCast ignores a cut-off last line and other versions', () => {
    expect(parseCast('{"version":1,"width":1,"height":1}\n')).toBeUndefined()
    const cast = parseCast('{"version":2,"width":80,"height":24}\n[0.1,"o","a"]\n[0.2,"o"')
    expect(cast?.events).toHaveLength(1)
  })
})
