// The abstract map: named places with a dimension, coordinates, what can be found there and how a
// place becomes known. Travel time comes from the distance between two places in one dimension.
import type { Dimension } from '../../src/contracts/index.js'
import { TRAVEL_BLOCKS_PER_SECOND } from './constants.js'

/** How a place becomes known to the team: from the start, by exploring, by walking through a portal, by eyes. */
export type Reveal = 'start' | 'explore' | 'portal' | 'triangulate'

export interface Place {
  readonly name: string
  readonly dimension: Dimension
  readonly x: number
  readonly z: number
  /** What can be gathered, fought or built here: block names, mob names, "logs", "water", ... */
  readonly features: readonly string[]
  readonly reveal: Reveal
  /** Where a portal at this place leads. */
  readonly portalTo?: string
}

export type PlaceMap = Readonly<Record<string, Place>>

// Coordinates are estimates; the stronghold is where the S0 test world has it (docs 09 §9.3).
// Nether coordinates are already divided by 8.
const DEFAULT_PLACE_LIST: readonly Place[] = [
  {
    name: 'camp',
    dimension: 'overworld',
    x: 0,
    z: 0,
    reveal: 'start',
    features: ['stone', 'water', 'farmland'],
  },
  { name: 'forest', dimension: 'overworld', x: 60, z: -40, reveal: 'start', features: ['logs', 'spider'] },
  {
    name: 'plains_animals',
    dimension: 'overworld',
    x: -90,
    z: 70,
    reveal: 'start',
    features: ['cow', 'pig', 'chicken'],
  },
  { name: 'sheep_field', dimension: 'overworld', x: 120, z: 90, reveal: 'start', features: ['sheep'] },
  {
    name: 'nether_portal_site',
    dimension: 'overworld',
    x: 40,
    z: 60,
    reveal: 'start',
    features: ['portal_site', 'stone'],
    portalTo: 'nether_hub',
  },
  {
    name: 'cave_iron',
    dimension: 'overworld',
    x: -150,
    z: -120,
    reveal: 'explore',
    features: ['stone', 'coal_ore', 'iron_ore', 'gravel', 'zombie', 'skeleton', 'spider'],
  },
  {
    name: 'deep_diamonds',
    dimension: 'overworld',
    x: -260,
    z: 200,
    reveal: 'explore',
    features: ['coal_ore', 'iron_ore', 'gold_ore', 'diamond_ore', 'lava', 'creeper'],
  },
  {
    name: 'lava_pool',
    dimension: 'overworld',
    x: -230,
    z: 240,
    reveal: 'explore',
    features: ['lava', 'water', 'obsidian'],
  },
  {
    name: 'village',
    dimension: 'overworld',
    x: 420,
    z: 260,
    reveal: 'explore',
    features: ['farmland', 'villager'],
  },
  {
    name: 'stronghold',
    dimension: 'overworld',
    x: -1264,
    z: -1856,
    reveal: 'triangulate',
    features: ['end_portal_frames'],
    portalTo: 'end_island',
  },
  {
    name: 'nether_hub',
    dimension: 'the_nether',
    x: 5,
    z: 8,
    reveal: 'portal',
    features: ['netherrack'],
    portalTo: 'nether_portal_site',
  },
  { name: 'fortress', dimension: 'the_nether', x: 110, z: -90, reveal: 'explore', features: ['blaze'] },
  { name: 'bastion', dimension: 'the_nether', x: -90, z: 130, reveal: 'explore', features: ['piglin'] },
  {
    name: 'warped_forest',
    dimension: 'the_nether',
    x: -140,
    z: -60,
    reveal: 'explore',
    features: ['enderman'],
  },
  {
    name: 'end_island',
    dimension: 'the_end',
    x: 0,
    z: 0,
    reveal: 'portal',
    features: ['end_crystals', 'dragon'],
  },
]

/** The default world map used when a scenario does not bring its own. */
export const DEFAULT_PLACES: PlaceMap = Object.freeze(
  Object.fromEntries(DEFAULT_PLACE_LIST.map((p) => [p.name, p])),
)

/** Seconds to walk between two places of one dimension. */
export function travelSeconds(from: Place, to: Place): number {
  return Math.hypot(from.x - to.x, from.z - to.z) / TRAVEL_BLOCKS_PER_SECOND
}

export function distanceBlocks(from: Place, to: Place): number {
  return Math.hypot(from.x - to.x, from.z - to.z)
}

/** Names of the places known at the start of a run. */
export function startingPlaces(places: PlaceMap): readonly string[] {
  return Object.values(places)
    .filter((p) => p.reveal === 'start')
    .map((p) => p.name)
}
