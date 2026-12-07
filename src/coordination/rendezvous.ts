// Rendezvous: attendance is measured from positions, never taken from what agents say.
import { distance, type Position } from '../runtime/index.js'
import type { Attendance, PositionLookup } from './mission-types.js'

/** Who stands within `radius` of `point` (attendance at a rendezvous is measured, never self-reported). */
export function attendance(
  point: Position,
  radius: number,
  expected: readonly string[],
  positions: PositionLookup,
): Attendance {
  const near = (name: string) => {
    const pos = positions(name)
    return Boolean(pos) && distance(pos as Position, point) <= radius
  }
  return {
    present: expected.filter(near),
    absent: expected.filter((name) => !near(name)),
  }
}
