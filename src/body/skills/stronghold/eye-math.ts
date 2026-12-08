// Pure geometry for finding a stronghold with eyes of ender: the heading of one throw and the point where
// several throws cross. No Mineflayer here, so every rule is a unit test.
import type { Position } from '../../../runtime/index.js'

/** A point on the ground plane; north is -z. */
export interface Point2 {
  readonly x: number
  readonly z: number
}

/** One throw: where the eye started and the unit vector it flew along. */
export interface EyeThrow {
  readonly origin: Point2
  readonly direction: Point2
}

/** An eye flies about 12 blocks sideways, so anything under this is not a heading. */
const MIN_FLIGHT_BLOCKS = 2
/** Throws closer together than this give lines that cross too shallowly (doc 04: about 200 blocks). */
export const MIN_BASELINE_BLOCKS = 200
/** Smaller crossing angles turn a tiny heading error into a long position error. */
const MIN_CROSSING_DEGREES = 1.5

const DEGREES_PER_RADIAN = 180 / Math.PI

/** The horizontal line an eye flew along, from its sampled positions in flight order; null when it barely moved. */
export function headingFromSamples(samples: readonly Position[]): EyeThrow | null {
  const first = samples[0]
  const last = samples.at(-1)
  if (!first || !last) return null
  const dx = last.x - first.x
  const dz = last.z - first.z
  const flown = Math.hypot(dx, dz)
  if (flown < MIN_FLIGHT_BLOCKS) return null
  return { origin: { x: first.x, z: first.z }, direction: { x: dx / flown, z: dz / flown } }
}

/** Minecraft yaw of a direction: 0 is south (+z), 90 is west (-x), range -180..180. */
export function yawDegrees(direction: Point2): number {
  return Math.atan2(-direction.x, direction.z) * DEGREES_PER_RADIAN
}

function gap(a: Point2, b: Point2): number {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

/** The largest distance between any two throw origins. */
export function baselineBlocks(throws: readonly EyeThrow[]): number {
  return throws.reduce(
    (widest, a) => throws.reduce((w, b) => Math.max(w, gap(a.origin, b.origin)), widest),
    0,
  )
}

/** Acute angle between two flight lines, in degrees. */
export function crossingDegrees(a: EyeThrow, b: EyeThrow): number {
  const cosine = Math.abs(a.direction.x * b.direction.x + a.direction.z * b.direction.z)
  return Math.acos(Math.min(1, cosine)) * DEGREES_PER_RADIAN
}

export type TriangulationFailure = 'NEED_TWO_THROWS' | 'TOO_CLOSE' | 'TOO_PARALLEL' | 'BEHIND'

export type Triangulation =
  | { readonly ok: true; readonly point: Point2; readonly spreadBlocks: number; readonly crossing: number }
  | { readonly ok: false; readonly reason: TriangulationFailure }

function widestCrossing(throws: readonly EyeThrow[]): number {
  return throws.reduce(
    (best, a) => throws.reduce((inner, b) => Math.max(inner, crossingDegrees(a, b)), best),
    0,
  )
}

/** Least-squares point closest to every flight line (for two throws, their intersection). */
function closestPoint(throws: readonly EyeThrow[]): Point2 | null {
  let [a, b, d, rx, rz] = [0, 0, 0, 0, 0]
  for (const { origin, direction } of throws) {
    const pxx = 1 - direction.x * direction.x
    const pzz = 1 - direction.z * direction.z
    const pxz = -direction.x * direction.z
    a += pxx
    b += pxz
    d += pzz
    rx += pxx * origin.x + pxz * origin.z
    rz += pxz * origin.x + pzz * origin.z
  }
  const det = a * d - b * b
  if (Math.abs(det) < Number.EPSILON) return null
  return { x: (d * rx - b * rz) / det, z: (a * rz - b * rx) / det }
}

function isAhead(point: Point2, { origin, direction }: EyeThrow): boolean {
  return (point.x - origin.x) * direction.x + (point.z - origin.z) * direction.z > 0
}

function distanceToLine(point: Point2, { origin, direction }: EyeThrow): number {
  return Math.abs((point.x - origin.x) * direction.z - (point.z - origin.z) * direction.x)
}

/** Where the lines of two or more throws meet; fails with a reason when they cannot fix a point. */
export function triangulate(throws: readonly EyeThrow[]): Triangulation {
  if (throws.length < 2) return { ok: false, reason: 'NEED_TWO_THROWS' }
  if (baselineBlocks(throws) < MIN_BASELINE_BLOCKS) return { ok: false, reason: 'TOO_CLOSE' }
  const crossing = widestCrossing(throws)
  if (crossing < MIN_CROSSING_DEGREES) return { ok: false, reason: 'TOO_PARALLEL' }
  const point = closestPoint(throws)
  if (!point) return { ok: false, reason: 'TOO_PARALLEL' }
  if (!throws.every((flight) => isAhead(point, flight))) return { ok: false, reason: 'BEHIND' }
  const squares = throws.map((flight) => distanceToLine(point, flight) ** 2)
  const spreadBlocks = Math.sqrt(squares.reduce((sum, s) => sum + s, 0) / throws.length)
  return { ok: true, point, spreadBlocks, crossing }
}
