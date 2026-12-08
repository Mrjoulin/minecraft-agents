// /locate replies and commands for the structures a world template records: stronghold, fortress,
// bastion, the nearest village (any biome type) and the nearest ruined portal.
import type { Dimension } from './manifest.js'
import type { Point2 } from './place-rules.js'

export interface LocatedPosition {
  readonly x: number
  readonly z: number
  /** Blocks from the command source in the reply, when the server includes it. */
  readonly distanceBlocks: number | null
}

export interface StructureQuery {
  readonly place: string
  /**
   * Structure ids without namespace; the nearest one found is the place. Villages come as one id per biome
   * type: `locate structure #minecraft:village` was seen returning a village 454 blocks away when a plains
   * village stood 182 blocks away, so each type is asked on its own.
   */
  readonly structures: readonly string[]
  readonly dimension: Dimension
  /** Recorded in manifests of built worlds; a screening needs only the required ones. */
  readonly required: boolean
}

const VILLAGE_TYPES: readonly string[] = Object.freeze([
  'village_plains',
  'village_desert',
  'village_savanna',
  'village_snowy',
  'village_taiga',
])

const RUINED_PORTAL_TYPES: readonly string[] = Object.freeze([
  'ruined_portal',
  'ruined_portal_desert',
  'ruined_portal_jungle',
  'ruined_portal_mountain',
  'ruined_portal_ocean',
  'ruined_portal_swamp',
])

/** Structures recorded in every template and screened for. Nether ones are searched from the portal exit under spawn. */
export const STRUCTURE_QUERIES: readonly StructureQuery[] = Object.freeze([
  { place: 'stronghold', structures: ['stronghold'], dimension: 'overworld', required: true },
  { place: 'village', structures: VILLAGE_TYPES, dimension: 'overworld', required: true },
  { place: 'ruined-portal', structures: RUINED_PORTAL_TYPES, dimension: 'overworld', required: false },
  { place: 'fortress', structures: ['fortress'], dimension: 'the_nether', required: true },
  { place: 'bastion', structures: ['bastion_remnant'], dimension: 'the_nether', required: true },
])

/** Structures answer `[x, ~, z]`; biomes answer `[x, y, z]`. */
const LOCATE_PATTERN = /at \[(-?\d+), (?:~|-?\d+), (-?\d+)\](?: \((\d+) blocks? away\))?/
/** y of the search origin in the Nether; /locate ignores it, but `positioned` wants three coordinates. */
const SEARCH_ORIGIN_Y = 64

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

function structureId(structure: string): string {
  return structure.startsWith('#') ? `#minecraft:${structure.slice(1)}` : `minecraft:${structure}`
}

/**
 * Queries in the structure's dimension, because /locate only searches where the command runs. With an
 * `origin` the search starts there (the same x and z in that dimension) instead of at the world spawn.
 */
export function locateCommand(structure: string, dimension: Dimension, origin?: Point2): string {
  const command = `locate structure ${structureId(structure)}`
  const from = origin ? ` positioned ${origin.x} ${SEARCH_ORIGIN_Y} ${origin.z}` : ''
  if (dimension === 'overworld' && !origin) return command
  return `execute in minecraft:${dimension}${from} run ${command}`
}
