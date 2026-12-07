// Opening a SQLite file and creating or checking its tables. Uses Node's built-in `node:sqlite`.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const SCHEMA_VERSION = 1
export const IN_MEMORY = ':memory:'
const BUSY_TIMEOUT_MS = 5000

/** The tables, in the order they are copied on import. */
export const TABLES = ['world_points', 'episodes', 'social', 'trust'] as const

const SCHEMA = `
CREATE TABLE IF NOT EXISTS world_points (
  name TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL,
  dimension TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  confidence REAL NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS world_points_kind ON world_points (kind);
CREATE TABLE IF NOT EXISTS episodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  tag TEXT,
  summary TEXT NOT NULL,
  code TEXT,
  importance REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS episodes_at ON episodes (at);
CREATE INDEX IF NOT EXISTS episodes_tag ON episodes (tag);
CREATE TABLE IF NOT EXISTS social (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  agent TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  amount REAL
);
CREATE INDEX IF NOT EXISTS social_agent ON social (agent);
CREATE TABLE IF NOT EXISTS trust (
  agent TEXT PRIMARY KEY,
  score REAL NOT NULL,
  updated_at INTEGER NOT NULL
);
`

export function userVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined
  return row?.user_version ?? 0
}

/** Opens (creating if needed) the database at `file`, or in memory for `:memory:`. Throws on a newer schema. */
export function openDatabase(file: string): DatabaseSync {
  if (file !== IN_MEMORY) fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`)
    if (file !== IN_MEMORY) db.exec('PRAGMA journal_mode = WAL')
    const version = userVersion(db)
    if (version > SCHEMA_VERSION) {
      throw new Error(`memory database ${file} has schema ${version}, newer than ${SCHEMA_VERSION}`)
    }
    db.exec(SCHEMA)
    if (version < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

/** Runs `fn` in one transaction: all its writes land or none do. */
export function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
