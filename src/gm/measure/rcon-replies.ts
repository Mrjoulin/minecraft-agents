// Turns the server's text replies to the measurement commands into validated values. Replies come from the
// server over RCON, so each parser checks the shape it expects and returns null for anything else; the
// reader turns a null into an error instead of measuring on a guess.
import { z } from 'zod'
import { DIMENSIONS, type Dimension } from '../../contracts/index.js'

const ItemCountsSchema = z.record(z.string().min(1), z.number().int().min(0))
const DimensionSchema = z.enum(DIMENSIONS)

const ITEM_ID = /id: "minecraft:([a-z0-9_]+)"/
const ITEM_COUNT = /count: (\d+)/
const ENTITY_DATA = /has the following entity data: /
const DIMENSION_VALUE = /"minecraft:([a-z_]+)"/
const TEST_COUNT = /^Test passed, count: (\d+)/
const SCORE_VALUE = /^\S+ has (-?\d+) \[/
const SCORE_UNSET = /none is set/
const OBJECTIVE_MISSING = /Unknown scoreboard objective/

/** Drops everything nested deeper than the first level of braces, e.g. an item's `components`. */
function stripNested(compound: string): string {
  let depth = 0
  let out = ''
  for (const ch of compound) {
    if (ch === '{') depth += 1
    if (depth <= 1) out += ch
    if (ch === '}') depth -= 1
  }
  return out
}

/** Top-level `{...}` entries of an NBT list such as `[{count: 4, id: "minecraft:oak_log"}, ...]`. */
function listCompounds(list: string): string[] {
  const compounds: string[] = []
  let depth = 0
  let start = -1
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '{') {
      if (depth === 0) start = i
      depth += 1
    } else if (list[i] === '}') {
      depth -= 1
      if (depth === 0 && start >= 0) compounds.push(list.slice(start, i + 1))
    }
  }
  return compounds
}

/**
 * `data get entity <player> Inventory` into item name to total count. An empty inventory reads `[]`; null
 * when the reply is not entity data (the player is not on the server) or the counts do not validate.
 */
export function parseItemList(reply: string): Record<string, number> | null {
  if (!ENTITY_DATA.test(reply)) return null
  const open = reply.indexOf('[')
  if (open < 0) return null
  const counts: Record<string, number> = {}
  for (const compound of listCompounds(reply.slice(open))) {
    const flat = stripNested(compound)
    const id = ITEM_ID.exec(flat)?.[1]
    if (!id) continue
    counts[id] = (counts[id] ?? 0) + Number(ITEM_COUNT.exec(flat)?.[1] ?? 1)
  }
  const parsed = ItemCountsSchema.safeParse(counts)
  return parsed.success ? parsed.data : null
}

/** `data get entity <player> Dimension`; null when the player is not on the server or the value is unknown. */
export function parseDimension(reply: string): Dimension | null {
  if (!ENTITY_DATA.test(reply)) return null
  const name = DIMENSION_VALUE.exec(reply)?.[1]
  const parsed = DimensionSchema.safeParse(name)
  return parsed.success ? parsed.data : null
}

/** `execute if entity ...`: how many matched. `Test failed` is 0; anything else is not a reply to the test. */
export function parseEntityTest(reply: string): number | null {
  const text = reply.trim()
  if (text === 'Test failed') return 0
  const match = TEST_COUNT.exec(text)
  return match?.[1] ? Number(match[1]) : null
}

export type ScoreReading = { readonly kind: 'value'; readonly value: number } | { readonly kind: 'missing' }

/**
 * `scoreboard players get`: the value, 0 for a player without a score, `missing` when the objective does not
 * exist yet; null for anything else.
 */
export function parseScoreReading(reply: string): ScoreReading | null {
  const text = reply.trim()
  if (OBJECTIVE_MISSING.test(text)) return { kind: 'missing' }
  if (SCORE_UNSET.test(text)) return { kind: 'value', value: 0 }
  const value = SCORE_VALUE.exec(text)?.[1]
  return value === undefined ? null : { kind: 'value', value: Number(value) }
}

/** `scoreboard objectives add`: made, or already there. */
export function isObjectiveReady(reply: string): boolean {
  return /Created new objective|already exists/.test(reply)
}
