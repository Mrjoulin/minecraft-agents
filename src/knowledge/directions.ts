import type { Direction } from '../contracts/index.js'
import { offset, type Position } from '../runtime/index.js'

const ANCHOR_DISTANCE = 18
const DIRECTION_VECTORS: Readonly<Record<Exclude<Direction, 'any'>, readonly [number, number]>> =
  Object.freeze({
    north: [0, -1],
    south: [0, 1],
    east: [1, 0],
    west: [-1, 0],
  })

/** Point ~18 blocks from `origin` in a compass direction, or null for 'any'. North is -z. */
export function directionAnchor(origin: Position, direction: Direction): Position | null {
  if (direction === 'any') return null
  const [dx, dz] = DIRECTION_VECTORS[direction]
  return offset(origin, dx * ANCHOR_DISTANCE, 0, dz * ANCHOR_DISTANCE)
}
