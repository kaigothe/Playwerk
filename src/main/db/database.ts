import { existsSync, renameSync } from 'node:fs'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/*
 * The local database (decision: `node:sqlite`, built into Electron, no native module): one file
 * in the app data for all projects, every row keyed by a project key. Main process only.
 * Migrations run in order, the version lives in `PRAGMA user_version`.
 */

export const MIGRATIONS: readonly string[] = [
  // 1: measurements (24 h load), run history, terminal recordings.
  `CREATE TABLE measurements (
     project TEXT NOT NULL, host TEXT NOT NULL, at INTEGER NOT NULL,
     metric TEXT NOT NULL, value REAL NOT NULL
   );
   CREATE INDEX measurements_lookup ON measurements (project, host, metric, at);
   CREATE TABLE runs (
     id INTEGER PRIMARY KEY, project TEXT NOT NULL, started INTEGER NOT NULL,
     finished INTEGER, playbook TEXT NOT NULL, target TEXT NOT NULL, outcome TEXT
   );
   CREATE INDEX runs_project ON runs (project, started);
   CREATE TABLE recordings (
     id INTEGER PRIMARY KEY, project TEXT NOT NULL, host TEXT NOT NULL,
     started INTEGER NOT NULL, file TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0
   );
   CREATE INDEX recordings_host ON recordings (project, host, started);`,
  // 2: how long a recording lasted.
  `ALTER TABLE recordings ADD COLUMN duration REAL;`,
  // 3: the run history (M4-05): what was run, and its events. Values of extra variables are not kept.
  `ALTER TABLE runs ADD COLUMN inventory TEXT;
   ALTER TABLE runs ADD COLUMN host_limit TEXT;
   ALTER TABLE runs ADD COLUMN options TEXT NOT NULL DEFAULT '{}';
   ALTER TABLE runs ADD COLUMN mode TEXT NOT NULL DEFAULT 'run';
   ALTER TABLE runs ADD COLUMN git_commit TEXT;
   ALTER TABLE runs ADD COLUMN git_dirty INTEGER;
   ALTER TABLE runs ADD COLUMN duration_ms INTEGER;
   ALTER TABLE runs ADD COLUMN exit_code INTEGER;
   ALTER TABLE runs ADD COLUMN truncated INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE run_hosts (
     run_id INTEGER NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
     host TEXT NOT NULL, PRIMARY KEY (run_id, host)
   );
   CREATE INDEX run_hosts_host ON run_hosts (host);
   CREATE TABLE run_events (
     run_id INTEGER NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
     seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (run_id, seq)
   );`,
  // 4: what kind of run it was (a drift check, M4-06, is told from a run the user started).
  `ALTER TABLE runs ADD COLUMN kind TEXT NOT NULL DEFAULT 'run';`,
]

export interface OpenResult {
  db: DatabaseSync
  /** Set when the file was damaged and moved aside; the database is new then. */
  repairedFrom?: string
}

/** Applies the migrations the database has not seen, each in a transaction. */
export function migrate(db: DatabaseSync, migrations: readonly string[] = MIGRATIONS): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (row.user_version > migrations.length)
    throw new Error(
      `The database is from a newer Playwerk (version ${row.user_version}, this one knows ${migrations.length}).`,
    )
  for (let version = row.user_version; version < migrations.length; version++) {
    db.exec('BEGIN')
    try {
      db.exec(migrations[version]!)
      db.exec(`PRAGMA user_version = ${version + 1}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}

function openChecked(file: string, migrations: readonly string[]): DatabaseSync {
  const db = new DatabaseSync(file)
  try {
    const check = db.prepare('PRAGMA quick_check').get() as { quick_check: string }
    if (check.quick_check !== 'ok') throw new Error(`Integrity check failed: ${check.quick_check}`)
    db.exec('PRAGMA journal_mode = WAL')
    db.exec('PRAGMA foreign_keys = ON')
    migrate(db, migrations)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

/** Opens (or creates) the database; a damaged file is renamed and a new one is created. */
export function openDatabase(
  file: string,
  migrations: readonly string[] = MIGRATIONS,
  now: () => number = Date.now,
): OpenResult {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  try {
    return { db: openChecked(file, migrations) }
  } catch (error) {
    // A newer version's file is not damaged: leave it alone.
    if (file === ':memory:' || /newer Playwerk/.test(String(error))) throw error
    const aside = `${file}.damaged-${now()}`
    if (existsSync(file)) renameSync(file, aside)
    for (const suffix of ['-wal', '-shm']) {
      if (existsSync(file + suffix)) renameSync(file + suffix, aside + suffix)
    }
    return { db: openChecked(file, migrations), repairedFrom: aside }
  }
}
