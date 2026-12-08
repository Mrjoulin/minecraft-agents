// A survey of a fresh world: where its spawn is, whether the spawn is dry land and where the structures a
// test run needs lie. Screening (screen.ts) and the template builder (build.ts) both start from it.
import type { ServerConsole } from '../../src/gm/index.js'
import { STRUCTURE_QUERIES, locateCommand, parseLocate, type StructureQuery } from './locate.js'
import type { Place } from './manifest.js'
import { horizontalDistance, isDry, netherPoint, type Point2, type SurfaceKind } from './place-rules.js'
import { findWorldSpawn, surfaceKind } from './probes.js'

/** Samples per side and spacing of the grid around spawn that must be dry. */
const SPAWN_CHECK_SIZE = 3
const SPAWN_CHECK_STEP = 6

export interface Survey {
  readonly spawn: Point2
  readonly spawnDry: boolean
  /** Structures that were found, by place name. */
  readonly places: Readonly<Record<string, Place>>
  /** Blocks from spawn to each found place; Nether places are measured from the portal exit under spawn. */
  readonly stats: Readonly<Record<string, number>>
  /** Required structures the server could not find. */
  readonly missing: readonly string[]
}

async function checkSpawnDry(rcon: ServerConsole, spawn: Point2): Promise<boolean> {
  const offset = Math.floor(SPAWN_CHECK_SIZE / 2)
  const kinds: SurfaceKind[] = []
  for (let row = -offset; row <= offset; row++) {
    for (let col = -offset; col <= offset; col++) {
      const point = { x: spawn.x + col * SPAWN_CHECK_STEP, z: spawn.z + row * SPAWN_CHECK_STEP }
      kinds.push(await surfaceKind(rcon, point, { lava: true }))
    }
  }
  return isDry(kinds)
}

/** The nearest of the query's structures to `from`, or null when the server found none. */
async function locateStructure(
  rcon: ServerConsole,
  query: StructureQuery,
  spawn: Point2,
): Promise<Place | null> {
  const origin = query.dimension === 'overworld' ? undefined : netherPoint(spawn)
  const from = origin ?? spawn
  let nearest: Place | null = null
  for (const structure of query.structures) {
    const located = parseLocate(await rcon.query(locateCommand(structure, query.dimension, origin)))
    if (!located) continue
    const place = { x: located.x, z: located.z, dimension: query.dimension }
    if (!nearest || horizontalDistance(place, from) < horizontalDistance(nearest, from)) nearest = place
  }
  return nearest
}

/** Locates every structure of `STRUCTURE_QUERIES` and measures it from spawn. */
export async function surveyWorld(rcon: ServerConsole): Promise<Survey> {
  const spawn = await findWorldSpawn(rcon)
  const spawnDry = await checkSpawnDry(rcon, spawn)
  const places: Record<string, Place> = {}
  const stats: Record<string, number> = {}
  const missing: string[] = []
  for (const query of STRUCTURE_QUERIES) {
    const place = await locateStructure(rcon, query, spawn)
    if (!place) {
      if (query.required) missing.push(query.place)
      continue
    }
    places[query.place] = place
    const from = query.dimension === 'overworld' ? spawn : netherPoint(spawn)
    stats[query.place] = horizontalDistance(place, from)
  }
  return { spawn, spawnDry, places, stats, missing }
}
