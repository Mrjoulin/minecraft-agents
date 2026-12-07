// Entity ids for the abstract world. The real skills pick their target by entity id (`fight`,
// `retreat`, `shoot`, `barter`, `destroy_crystal`); SimBody has mob kinds at places, not individual
// mobs. Every kind therefore has one stable id, and an agent reads the ids of what is around it from
// `look().entities`, as the real body reads `nearestEntity`. The ids carry no other information.
import { CRYSTALS_CAGED } from './constants.js'
import type { Place } from './places.js'

export interface SimEntity {
  readonly id: number
  readonly name: string
}

/** Mob kinds that exist as a place feature, in the order that fixes their ids. */
const MOB_KINDS = ['zombie', 'skeleton', 'spider', 'creeper', 'blaze', 'enderman', 'piglin'] as const

const MOB_ID_BASE = 1000
/** Crystal ids are `CRYSTAL_ID_BASE + slot`; see `crystalIds`. */
const CRYSTAL_ID_BASE = 2000
const CRYSTAL_FEATURE = 'end_crystals'
const CRYSTAL_NAME = 'end_crystal'

/** The mob kind an entity id stands for, or null for an id that is no mob. */
export function mobKindOf(id: number): string | null {
  return MOB_KINDS[id - MOB_ID_BASE] ?? null
}

/**
 * Ids of the crystals that are still standing. SimBody counts crystals and does not track which one
 * broke, so the survivors are always the slots `0 .. left - 1`; the lowest slots are the caged ones
 * (the last to fall). Breaking any standing crystal frees the highest slot.
 */
export function crystalIds(left: number): readonly number[] {
  return Array.from({ length: Math.max(0, left) }, (_, slot) => CRYSTAL_ID_BASE + slot)
}

/** True when the crystal with this id stands in a cage (it needs pillaring, not arrows). */
export function isCagedCrystal(id: number): boolean {
  return id - CRYSTAL_ID_BASE < CRYSTALS_CAGED
}

/** What an agent at `place` can see and name: the mobs there, and the standing end crystals. */
export function entitiesAt(place: Place, crystalsLeft: number): readonly SimEntity[] {
  const mobs = MOB_KINDS.filter((kind) => place.features.includes(kind)).map((kind) => ({
    id: MOB_ID_BASE + MOB_KINDS.indexOf(kind),
    name: kind,
  }))
  const crystals = place.features.includes(CRYSTAL_FEATURE)
    ? crystalIds(crystalsLeft).map((id) => ({ id, name: CRYSTAL_NAME }))
    : []
  return Object.freeze([...mobs, ...crystals])
}
