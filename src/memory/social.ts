// Social log: what others said to me, promises, rewards and punishments received, and trust per agent.
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { inTransaction } from './database.js'
import { parseInput, parseRow } from './rows.js'
import {
  SocialEntrySchema,
  SocialInputSchema,
  TrustSchema,
  type SocialEntry,
  type SocialInput,
  type SocialKind,
  type Trust,
} from './types.js'

const TrustRowSchema = z
  .object({ agent: z.string(), score: z.number(), updated_at: z.number() })
  .transform(({ updated_at, ...rest }) => ({ ...rest, updatedAt: updated_at }))
  .pipe(TrustSchema)

/** How much one entry of a kind moves trust in that agent, on the scale -1 to 1. */
export const TRUST_DELTA: Readonly<Record<SocialKind, number>> = Object.freeze({
  heard: 0,
  said: 0,
  promise: 0,
  promise_kept: 0.1,
  promise_broken: -0.2,
  reward: 0.1,
  punishment: -0.1,
})

const TRUST_MIN = -1
const TRUST_MAX = 1
const DEFAULT_QUERY_LIMIT = 50

export interface SocialQuery {
  readonly agent?: string
  readonly kind?: SocialKind
  readonly since?: number
  /** At most this many, newest first. */
  readonly limit?: number
}

export interface SocialRepo {
  readonly log: (input: SocialInput) => SocialEntry
  readonly query: (query?: SocialQuery) => SocialEntry[]
  /** Trust in `agent`, from -1 to 1; 0 for someone never rated. */
  readonly trust: (agent: string) => number
  readonly trustTable: () => Trust[]
  readonly adjustTrust: (agent: string, delta: number, at?: number) => number
}

export function createSocialRepo(db: DatabaseSync, now: () => number, retention: number): SocialRepo {
  function trust(agent: string): number {
    const row = db.prepare('SELECT * FROM trust WHERE agent = ?').get(agent)
    return row ? parseRow(TrustRowSchema, row, 'trust').score : 0
  }

  function trustTable(): Trust[] {
    const rows = db.prepare('SELECT * FROM trust ORDER BY score DESC, agent').all()
    return rows.map((r) => parseRow(TrustRowSchema, r, 'trust'))
  }

  function adjustTrust(agent: string, delta: number, at = now()): number {
    const score = Math.min(TRUST_MAX, Math.max(TRUST_MIN, trust(agent) + delta))
    db.prepare(
      `INSERT INTO trust (agent, score, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(agent) DO UPDATE SET score = excluded.score, updated_at = excluded.updated_at`,
    ).run(agent, score, at)
    return score
  }

  function log(input: SocialInput): SocialEntry {
    const { trustDelta, ...e } = parseInput(SocialInputSchema, input, 'social entry')
    const at = e.at ?? now()
    return inTransaction(db, () => {
      const result = db
        .prepare('INSERT INTO social (at, agent, kind, text, amount) VALUES (?, ?, ?, ?, ?)')
        .run(at, e.agent, e.kind, e.text, e.amount)
      const id = Number(result.lastInsertRowid)
      db.prepare('DELETE FROM social WHERE id <= ?').run(id - retention)
      const delta = trustDelta ?? TRUST_DELTA[e.kind]
      if (delta !== 0) adjustTrust(e.agent, delta, at)
      return { ...e, id, at }
    })
  }

  function query(q: SocialQuery = {}): SocialEntry[] {
    const rows = db
      .prepare(
        `SELECT * FROM social WHERE (:agent IS NULL OR agent = :agent) AND (:kind IS NULL OR kind = :kind)
           AND (:since IS NULL OR at >= :since)
         ORDER BY at DESC, id DESC LIMIT :limit`,
      )
      .all({
        agent: q.agent ?? null,
        kind: q.kind ?? null,
        since: q.since ?? null,
        limit: q.limit ?? DEFAULT_QUERY_LIMIT,
      })
    return rows.map((r) => parseRow(SocialEntrySchema, r, 'social'))
  }

  return { log, query, trust, trustTable, adjustTrust }
}
