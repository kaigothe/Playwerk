import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrate, openDatabase } from './database'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'playwerk-db-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const version = (db: DatabaseSync) =>
  (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version

describe('migrations', () => {
  it('create everything from an empty database', () => {
    const { db } = openDatabase(':memory:')
    expect(version(db)).toBe(MIGRATIONS.length)
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map((t) => t.name)
    expect(tables).toEqual(expect.arrayContaining(['measurements', 'runs', 'recordings']))
  })

  it('bring a database of every earlier version up to date, keeping its data', () => {
    const steps = ['CREATE TABLE a (x)', 'ALTER TABLE a ADD COLUMN y', 'ALTER TABLE a ADD COLUMN z']
    for (let from = 0; from < steps.length; from++) {
      const db = new DatabaseSync(':memory:')
      migrate(db, steps.slice(0, from))
      if (from > 0) db.exec('INSERT INTO a (x) VALUES (1)')
      migrate(db, steps)
      expect(version(db)).toBe(steps.length)
      if (from > 0)
        expect(db.prepare('SELECT x, y, z FROM a').get()).toMatchObject({ x: 1, y: null, z: null })
    }
  })

  it('roll a failing step back and keep the version', () => {
    const db = new DatabaseSync(':memory:')
    expect(() => migrate(db, ['CREATE TABLE a (x)', 'CREATE TABLE a (x)'])).toThrow()
    expect(version(db)).toBe(1)
  })

  it('refuse a database from a newer version without touching it', () => {
    const file = join(temp(), 'p.db')
    const first = openDatabase(file).db
    first.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`)
    first.close()
    expect(() => openDatabase(file)).toThrow(/newer Playwerk/)
    expect(readdirSync(join(file, '..')).some((f) => f.includes('damaged'))).toBe(false)
  })
})

describe('the file', () => {
  it('uses WAL and keeps data between openings', () => {
    const file = join(temp(), 'p.db')
    const one = openDatabase(file).db
    expect(
      (one.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode,
    ).toBe('wal')
    one.prepare('INSERT INTO measurements VALUES (?,?,?,?,?)').run('p', 'h', 1, 'load', 0.5)
    one.close()
    const two = openDatabase(file).db
    expect(two.prepare('SELECT value FROM measurements').get()).toEqual({ value: 0.5 })
    two.close()
  })

  it('moves a damaged file aside and starts a new database', () => {
    const file = join(temp(), 'p.db')
    writeFileSync(file, 'this is not a database, just text that is long enough '.repeat(100))
    const { db, repairedFrom } = openDatabase(file, MIGRATIONS, () => 42)
    expect(repairedFrom).toBe(`${file}.damaged-42`)
    expect(version(db)).toBe(MIGRATIONS.length)
    expect(readdirSync(join(file, '..')).sort()).toEqual(
      expect.arrayContaining(['p.db', 'p.db.damaged-42']),
    )
    db.close()
  })
})
