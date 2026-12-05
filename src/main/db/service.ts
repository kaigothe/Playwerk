import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { app } from 'electron'
import type { DatabaseSync } from 'node:sqlite'
import { log } from '../log'
import { openDatabase } from './database'

/*
 * One database for all projects, in the app data (`playwerk.db`); rows carry a project key
 * (a short hash of the project folder), so projects never see each other's data and nothing
 * is written into a project folder.
 */

let database: DatabaseSync | undefined

export function projectKey(root: string): string {
  return createHash('sha256').update(root).digest('hex').slice(0, 16)
}

export function databaseFile(): string {
  return join(app.getPath('userData'), 'playwerk.db')
}

export function getDatabase(): DatabaseSync {
  if (!database) {
    const { db, repairedFrom } = openDatabase(databaseFile())
    if (repairedFrom)
      log.warn(`The database was damaged; moved to ${repairedFrom}, a new one was created.`)
    database = db
  }
  return database
}

export function closeDatabase(): void {
  database?.close()
  database = undefined
}
