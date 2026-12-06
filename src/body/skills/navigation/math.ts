// Direction and routing helpers for long travel. Pure so the 1,000-block trip logic is testable
// without a server.
import type { Position } from '../../../runtime/index.js'

export const DIRECTIONS = ['north', 'east', 'south', 'west'] as const
export type Direction = (typeof DIRECTIONS)[number]

const VECTORS: Readonly<Record<Direction, { readonly x: number; readonly z: number }>> = Object.freeze({
  north: { x: 0, z: -1 },
  south: { x: 0, z: 1 },
  east: { x: 1, z: 0 },
  west: { x: -1, z: 0 },
})

export function directionVector(direction: Direction): { readonly x: number; readonly z: number } {
  return VECTORS[direction]
}

/** A point `distance` blocks from `from` along a cardinal direction, at the same height. */
export function targetInDirection(from: Position, direction: Direction, distance: number): Position {
  const vector = VECTORS[direction]
  return { x: from.x + vector.x * distance, y: from.y, z: from.z + vector.z * distance }
}

/** Splits a straight route into legs no longer than `step` blocks, target last. */
export function travelLegs(from: Position, target: Position, step: number): readonly Position[] {
  if (step <= 0) throw new Error(`travel step must be positive, got ${step}`)
  const dx = target.x - from.x
  const dz = target.z - from.z
  const distance = Math.hypot(dx, dz)
  const count = Math.max(1, Math.ceil(distance / step))
  return Array.from({ length: count }, (_, index) => {
    const progress = (index + 1) / count
    return { x: from.x + dx * progress, y: from.y, z: from.z + dz * progress }
  })
}

/** Square spiral of offsets around the origin, nearest ring first; used by explore. */
export function spiralOffsets(radius: number, step: number): readonly Position[] {
  if (radius < 0 || step <= 0) throw new Error('radius must be non-negative and step positive')
  const points: Position[] = []
  for (let ring = step; ring <= radius; ring += step) {
    for (let offset = -ring; offset <= ring; offset += step) {
      points.push({ x: offset, y: 0, z: -ring })
      points.push({ x: offset, y: 0, z: ring })
    }
    for (let offset = -ring + step; offset <= ring - step; offset += step) {
      points.push({ x: -ring, y: 0, z: offset })
      points.push({ x: ring, y: 0, z: offset })
    }
  }
  return points
}
