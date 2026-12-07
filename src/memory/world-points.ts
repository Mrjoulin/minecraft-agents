// World points: named places the agent has seen, with where, when and how sure it is.
import type { DatabaseSync } from 'node:sqlite'
import { distance, type Position } from '../runtime/index.js'
import type { Dimension } from '../contracts/index.js'
import { parseInput, parseRow } from './rows.js'
import { PointInputSchema, WorldPointSchema, type PointInput, type WorldPoint } from './types.js'
import { z } from 'zod'

const PointRowSchema = z
  .object({
    name: z.string(),
    kind: z.string(),
    x: z.number(),
    y: z.number(),
    z: z.number(),
    dimension: z.string(),
    last_seen: z.number(),
    confidence: z.number(),
    note: z.string().nullable(),
  })
  .transform(({ last_seen, ...rest }) => ({ ...rest, lastSeen: last_seen }))
  .pipe(WorldPointSchema)

export interface NearestOptions {
  readonly dimension?: Dimension
  /** Ignore points the agent is less sure about than this. */
  readonly minConfidence?: number
}

export interface PointFilter {
  readonly kind?: string
  readonly dimension?: Dimension
}

export interface WorldPointRepo {
  readonly remember: (input: PointInput) => WorldPoint
  readonly recall: (name: string) => WorldPoint | null
  readonly forget: (name: string) => boolean
  readonly list: (filter?: PointFilter) => WorldPoint[]
  readonly nearest: (kind: string, from: Position, options?: NearestOptions) => WorldPoint | null
}

const UPSERT = `INSERT INTO world_points (name, kind, x, y, z, dimension, last_seen, confidence, note)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(name) DO UPDATE SET kind = excluded.kind, x = excluded.x, y = excluded.y, z = excluded.z,
  dimension = excluded.dimension, last_seen = excluded.last_seen, confidence = excluded.confidence,
  note = excluded.note`

export function createWorldPointRepo(db: DatabaseSync, now: () => number): WorldPointRepo {
  function recall(name: string): WorldPoint | null {
    const row = db.prepare('SELECT * FROM world_points WHERE name = ?').get(name)
    return row ? parseRow(PointRowSchema, row, 'world_points') : null
  }

  function remember(input: PointInput): WorldPoint {
    const p = parseInput(PointInputSchema, input, 'world point')
    const lastSeen = p.lastSeen ?? now()
    db.prepare(UPSERT).run(p.name, p.kind, p.x, p.y, p.z, p.dimension, lastSeen, p.confidence, p.note)
    return { ...p, lastSeen }
  }

  function forget(name: string): boolean {
    return Number(db.prepare('DELETE FROM world_points WHERE name = ?').run(name).changes) > 0
  }

  function list(filter: PointFilter = {}): WorldPoint[] {
    const rows = db
      .prepare(
        `SELECT * FROM world_points WHERE (:kind IS NULL OR kind = :kind) AND (:dimension IS NULL OR dimension = :dimension)
         ORDER BY last_seen DESC, name`,
      )
      .all({ kind: filter.kind ?? null, dimension: filter.dimension ?? null })
    return rows.map((r) => parseRow(PointRowSchema, r, 'world_points'))
  }

  function nearest(kind: string, from: Position, options: NearestOptions = {}): WorldPoint | null {
    const { dimension = 'overworld', minConfidence = 0 } = options
    const candidates = list({ kind, dimension }).filter((p) => p.confidence >= minConfidence)
    let best: WorldPoint | null = null
    let bestDistance = Infinity
    for (const p of candidates) {
      const d = distance(from, p)
      if (d < bestDistance) {
        best = p
        bestDistance = d
      }
    }
    return best
  }

  return { remember, recall, forget, list, nearest }
}
