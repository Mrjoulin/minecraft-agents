// Finds a dry forest spot near spawn for the first milestone (a team that starts by chopping wood).
// `locate biome` gives places to look; the surface scan and the choice of a spot are place-rules.ts.
// The first `locate biome minecraft:forest` pick of the hand-made world was the middle of a lake, so a biome
// point is never used as it is: a spot is accepted only when its surroundings hold trunks and no water.
import type { ServerConsole } from '../../src/gm/index.js'
import { parseLocate } from './locate.js'
import { horizontalDistance, pickForestSpot, type ForestSpot, type Point2 } from './place-rules.js'
import { scanSurface } from './probes.js'

/** Biome tags searched from spawn; forests and taigas both have the trunks a wood-chopping start needs. */
const FOREST_BIOME_TAGS: readonly string[] = Object.freeze(['is_forest', 'is_taiga'])
/** A scan covers `SCAN_SIZE` samples a side, `SCAN_STEP` blocks apart: 128 blocks around its centre. */
const SCAN_SIZE = 64
const SCAN_STEP = 2

async function biomeCentres(rcon: ServerConsole, spawn: Point2): Promise<readonly Point2[]> {
  const centres: Point2[] = [spawn]
  for (const tag of FOREST_BIOME_TAGS) {
    const located = parseLocate(await rcon.query(`locate biome #minecraft:${tag}`))
    if (located) centres.push({ x: located.x, z: located.z })
  }
  return centres.sort((a, b) => horizontalDistance(a, spawn) - horizontalDistance(b, spawn))
}

export interface ForestFinding {
  readonly spot: ForestSpot
  readonly distanceFromSpawn: number
}

/** The dry trunk-rich spot nearest to spawn among the scans around spawn and the nearest forest biomes. */
export async function findForest(rcon: ServerConsole, spawn: Point2): Promise<ForestFinding | null> {
  let best: ForestFinding | null = null
  for (const centre of await biomeCentres(rcon, spawn)) {
    const spot = pickForestSpot(await scanSurface(rcon, centre, SCAN_SIZE, SCAN_STEP))
    if (!spot) continue
    const distanceFromSpawn = horizontalDistance(spot, spawn)
    if (!best || distanceFromSpawn < best.distanceFromSpawn) best = { spot, distanceFromSpawn }
  }
  return best
}
