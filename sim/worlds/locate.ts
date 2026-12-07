// /locate replies and commands for the structures a world template records: stronghold, fortress,
// bastion and the nearest village (any biome type).
import type { Dimension } from './manifest.js'

export const VILLAGE_STRUCTURES = [
  'village_plains',
  'village_desert',
  'village_savanna',
  'village_snowy',
  'village_taiga',
] as const

export interface LocatedPosition {
  readonly x: number
  readonly z: number
  /** Blocks from the command source in the reply, when the server includes it. */
  readonly distanceBlocks: number | null
}

export interface StructureQuery {
  readonly place: string
  readonly structure: string
  readonly dimension: Dimension
}

/** Structures recorded in every template; villages are queried per biome and reduced to one place. */
export const STRUCTURE_QUERIES: readonly StructureQuery[] = Object.freeze([
  { place: 'stronghold', structure: 'stronghold', dimension: 'overworld' },
  { place: 'fortress', structure: 'fortress', dimension: 'the_nether' },
  { place: 'bastion', structure: 'bastion_remnant', dimension: 'the_nether' },
])

const LOCATE_PATTERN = /at \[(-?\d+), ~, (-?\d+)\](?: \((\d+) blocks? away\))?/

/** `The nearest minecraft:stronghold is at [1712, ~, 768] (1905 blocks away)` → x, z, distance. */
export function parseLocate(reply: string): LocatedPosition | null {
  const match = LOCATE_PATTERN.exec(reply)
  if (!match?.[1] || !match[2]) return null
  return {
    x: Number(match[1]),
    z: Number(match[2]),
    distanceBlocks: match[3] === undefined ? null : Number(match[3]),
  }
}

/** Queries in the structure's dimension, because /locate only searches where the command runs. */
export function locateCommand(structure: string, dimension: Dimension): string {
  const command = `locate structure minecraft:${structure}`
  return dimension === 'overworld' ? command : `execute in minecraft:${dimension} run ${command}`
}

/** The candidate closest to the command source; uses the reply distance or the origin when absent. */
export function nearestByDistance<T extends { readonly located: LocatedPosition }>(
  candidates: readonly T[],
): T | null {
  let nearest: T | null = null
  let nearestDistance = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    const distance = candidate.located.distanceBlocks ?? Math.hypot(candidate.located.x, candidate.located.z)
    if (distance < nearestDistance) {
      nearest = candidate
      nearestDistance = distance
    }
  }
  return nearest
}
