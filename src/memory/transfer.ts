// Copying one agent's database to and from a checkpoint folder, safely while the store is open.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { errorMessage } from '../runtime/index.js'
import { SCHEMA_VERSION, TABLES, inTransaction, userVersion } from './database.js'

export const DB_EXTENSION = '.sqlite'

export type TransferResult =
  { readonly ok: true; readonly file: string } | { readonly ok: false; readonly message: string }

export function databaseFileName(agent: string): string {
  return `${agent}${DB_EXTENSION}`
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/**
 * Writes a consistent copy of the open database to `<dir>/<agent>.sqlite`, replacing an older copy.
 * `VACUUM INTO` copies a committed snapshot, so the write-ahead log needs no separate handling; the
 * log is still folded into the main file first so the live file is also complete on disk.
 */
export function exportDatabase(
  db: DatabaseSync,
  agent: string,
  dir: string,
  isFile: boolean,
): TransferResult {
  const target = path.join(dir, databaseFileName(agent))
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.rmSync(target, { force: true })
    if (isFile) db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    db.exec(`VACUUM INTO ${sqlString(target)}`)
    return { ok: true, file: target }
  } catch (err) {
    return { ok: false, message: `could not export memory of ${agent} to ${target}: ${errorMessage(err)}` }
  }
}

function checkCopy(source: string): string | null {
  const copy = new DatabaseSync(source, { readOnly: true })
  try {
    const version = userVersion(copy)
    if (version !== SCHEMA_VERSION) return `schema ${version}, expected ${SCHEMA_VERSION}`
    for (const table of TABLES) copy.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()
    return null
  } finally {
    copy.close()
  }
}

/**
 * Replaces everything in the open database with the contents of `<dir>/<agent>.sqlite`, in one
 * transaction: if the copy is missing, of another schema or damaged, the live data stays as it was.
 */
export function importDatabase(db: DatabaseSync, agent: string, dir: string): TransferResult {
  const source = path.join(dir, databaseFileName(agent))
  if (!fs.existsSync(source)) return { ok: false, message: `no memory of ${agent} in ${dir}` }
  try {
    const problem = checkCopy(source)
    if (problem) return { ok: false, message: `memory copy ${source} is not usable: ${problem}` }
    db.exec(`ATTACH DATABASE ${sqlString(source)} AS incoming`)
    try {
      inTransaction(db, () => {
        for (const table of TABLES) {
          db.exec(`DELETE FROM main.${table}`)
          db.exec(`INSERT INTO main.${table} SELECT * FROM incoming.${table}`)
        }
      })
    } finally {
      db.exec('DETACH DATABASE incoming')
    }
    return { ok: true, file: source }
  } catch (err) {
    return { ok: false, message: `could not import memory of ${agent} from ${source}: ${errorMessage(err)}` }
  }
}
