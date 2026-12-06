// Coordinates for the abstract map. The real skills take block positions; SimBody only knows named
// places, so a position is mapped to the place it falls into. Skills never see a place name from
// outside: an agent reads the positions of the places it knows from `look().positions`.
import { z } from 'zod'
import type { Position } from '../../src/runtime/index.js'
import type { Place } from './places.js'

/** The same shape the real skills validate (`x`, `y`, `z`, all numbers). */
export const PositionSchema = z.object({ x: z.number(), y: z.number(), z: z.number() })

/** Height every place is reported at: SimBody has no terrain, only the horizontal map. */
const SURFACE_Y = 64

/** A position belongs to a place when it is this close (horizontally) to the place's centre. */
const PLACE_RADIUS_BLOCKS = 24

/** The position an agent is told for a place. */
export function placePosition(place: Place): Position {
  return { x: place.x, y: SURFACE_Y, z: place.z }
}

/** The horizontal distance between a position and a place centre (heights are ignored). */
function distanceToPlace(place: Place, at: Position): number {
  return Math.hypot(place.x - at.x, place.z - at.z)
}

/** True when `at` falls into `place`; `reach` widens the circle like the `range` of `go_to`. */
export function isWithinPlace(place: Place, at: Position, reach = 0): boolean {
  return distanceToPlace(place, at) <= PLACE_RADIUS_BLOCKS + Math.max(0, reach)
}

/** The nearest of `places` that `at` falls into, or null. */
export function placeAt(places: readonly Place[], at: Position, reach = 0): Place | null {
  const inside = places.filter((p) => isWithinPlace(p, at, reach))
  return [...inside].sort((a, b) => distanceToPlace(a, at) - distanceToPlace(b, at))[0] ?? null
}
