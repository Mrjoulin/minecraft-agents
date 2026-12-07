// Episodes: what happened to the agent (skill results, failures with codes, missions, reflections).
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { parseInput, parseRow } from './rows.js'
import {
  EpisodeInputSchema,
  EpisodeSchema,
  type Episode,
  type EpisodeInput,
  type EpisodeKind,
} from './types.js'

const EpisodeRowSchema = EpisodeSchema

/** How much each kind of episode matters before it ages. */
const DEFAULT_IMPORTANCE: Readonly<Record<EpisodeKind, number>> = Object.freeze({
  failure: 0.8,
  reflection: 0.7,
  mission: 0.6,
  skill: 0.3,
  note: 0.3,
})

export interface EpisodeQuery {
  readonly kind?: EpisodeKind
  readonly tag?: string
  /** Inclusive lower bound on time, milliseconds. */
  readonly since?: number
  /** Inclusive upper bound on time, milliseconds. */
  readonly until?: number
  /** At most this many, newest first. */
  readonly limit?: number
}

const QueryLimitSchema = z.number().int().positive()
const DEFAULT_QUERY_LIMIT = 50

export interface EpisodeRepo {
  readonly append: (input: EpisodeInput) => Episode
  readonly query: (query?: EpisodeQuery) => Episode[]
}

export function createEpisodeRepo(db: DatabaseSync, now: () => number, retention: number): EpisodeRepo {
  function append(input: EpisodeInput): Episode {
    const e = parseInput(EpisodeInputSchema, input, 'episode')
    const at = e.at ?? now()
    const importance = e.importance ?? DEFAULT_IMPORTANCE[e.kind]
    const result = db
      .prepare('INSERT INTO episodes (at, kind, tag, summary, code, importance) VALUES (?, ?, ?, ?, ?, ?)')
      .run(at, e.kind, e.tag, e.summary, e.code, importance)
    db.prepare('DELETE FROM episodes WHERE id <= ?').run(Number(result.lastInsertRowid) - retention)
    return { ...e, id: Number(result.lastInsertRowid), at, importance }
  }

  function query(q: EpisodeQuery = {}): Episode[] {
    const limit = QueryLimitSchema.parse(q.limit ?? DEFAULT_QUERY_LIMIT)
    const rows = db
      .prepare(
        `SELECT * FROM episodes
         WHERE (:kind IS NULL OR kind = :kind) AND (:tag IS NULL OR tag = :tag)
           AND (:since IS NULL OR at >= :since) AND (:until IS NULL OR at <= :until)
         ORDER BY at DESC, id DESC LIMIT :limit`,
      )
      .all({
        kind: q.kind ?? null,
        tag: q.tag ?? null,
        since: q.since ?? null,
        until: q.until ?? null,
        limit,
      })
    return rows.map((r) => parseRow(EpisodeRowSchema, r, 'episodes'))
  }

  return { append, query }
}
