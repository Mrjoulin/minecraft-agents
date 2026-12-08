// The place table of one body: where it joined and the chests, crafting tables, furnaces and portals it
// has seen, plus places it named itself. Pure functions over an immutable list; `place-book.ts` holds the
// current table. A place is only added from what the agent perceived (rule 4 in AGENTS.md).
import type { PlaceInfo } from '../../contracts/index.js'

const SIGHTED_KINDS = ['chest', 'crafting-table', 'furnace', 'nether-portal', 'end-portal'] as const

export type SightedKind = (typeof SIGHTED_KINDS)[number]

export type PlaceTable = readonly PlaceInfo[]

export const EMPTY_TABLE: PlaceTable = Object.freeze([])

/** Most places one body keeps: the prompt lists them all, so the table stays short. */
export const MAX_PLACES = 48

const MARKED_KIND = 'marked'
const SPAWN_NAME = 'spawn'
const MAX_NAME_LENGTH = 32
const NAME_PATTERN = /^[a-z][a-z0-9_-]*$/
const GENERATED_NAME = new RegExp(`^(${SIGHTED_KINDS.join('|')})-\\d+$`)

/** Blocks closer than this count as one place (a double chest is two blocks; a portal is many). */
const MERGE_RADIUS_BLOCKS: Readonly<Record<SightedKind, number>> = {
  chest: 1,
  'crafting-table': 0,
  furnace: 0,
  'nether-portal': 4,
  'end-portal': 4,
}

/** A spot in a dimension. */
export interface Spot {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly dimension: string
}

export interface Sighting extends Spot {
  readonly kind: SightedKind
}

export type MarkResult =
  | { readonly ok: true; readonly table: PlaceTable; readonly place: PlaceInfo }
  | { readonly ok: false; readonly reason: string }

function whole(spot: Spot): Spot {
  return { x: Math.floor(spot.x), y: Math.floor(spot.y), z: Math.floor(spot.z), dimension: spot.dimension }
}

function isNear(a: PlaceInfo, b: Spot, radius: number): boolean {
  return (
    a.dimension === b.dimension &&
    Math.abs(a.x - b.x) <= radius &&
    Math.abs(a.y - b.y) <= radius &&
    Math.abs(a.z - b.z) <= radius
  )
}

/** Adds where the body joined; the first call wins, so a respawn does not move it. */
export function withSpawn(table: PlaceTable, at: Spot): PlaceTable {
  if (table.some((p) => p.name === SPAWN_NAME)) return table
  return [...table, { name: SPAWN_NAME, kind: SPAWN_NAME, ...whole(at) }]
}

/**
 * Adds something the body saw. A block already known (same kind, same dimension, within the merge radius)
 * changes nothing; a new one is named by kind and number (`chest-1`, `chest-2`).
 */
export function withSighting(table: PlaceTable, seen: Sighting): PlaceTable {
  const spot = whole(seen)
  const known = table.some((p) => p.kind === seen.kind && isNear(p, spot, MERGE_RADIUS_BLOCKS[seen.kind]))
  if (known || table.length >= MAX_PLACES) return table
  const number = table.filter((p) => p.kind === seen.kind).length + 1
  return [...table, { name: `${seen.kind}-${number}`, kind: seen.kind, ...spot }]
}

/** Why a name cannot be given to a place, or null when it can. */
export function nameProblem(name: string): string | null {
  if (name.length > MAX_NAME_LENGTH || !NAME_PATTERN.test(name)) {
    return `place name "${name}" must be lowercase letters, digits, - or _, start with a letter, at most ${MAX_NAME_LENGTH} characters`
  }
  if (name === SPAWN_NAME || GENERATED_NAME.test(name)) {
    return `place name "${name}" is already used for a place you did not name`
  }
  return null
}

/** Names the given spot; naming it again moves the place. */
export function withMarked(table: PlaceTable, name: string, at: Spot): MarkResult {
  const problem = nameProblem(name)
  if (problem) return { ok: false, reason: problem }
  const others = table.filter((p) => p.name !== name)
  if (others.length >= MAX_PLACES) return { ok: false, reason: `you already know ${MAX_PLACES} places` }
  const place: PlaceInfo = { name, kind: MARKED_KIND, ...whole(at) }
  return { ok: true, table: [...others, place], place }
}

export function findPlace(table: PlaceTable, name: string): PlaceInfo | null {
  return table.find((p) => p.name === name) ?? null
}
