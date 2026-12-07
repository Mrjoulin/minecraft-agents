import { createRequire } from 'node:module'
import type { Weapons } from 'minecrafthawkeye'
import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'

const ARROW_SPEED = 3
const AIR_DRAG = 0.99
const GRAVITY = 0.05
const MAX_FLIGHT_TICKS = 100
const MAX_RANGE = 120
const MIN_HORIZONTAL_RANGE = 0.01
const SEARCH_STEPS = 16
const MAX_PITCH = (85 * Math.PI) / 180
const MAX_PITCH_ADJUSTMENT = Math.PI / 4
const MAX_HIGH_PITCH = (89 * Math.PI) / 180
const MIN_HIGH_PITCH = Math.PI / 4
const HIGH_SCAN_STEPS = 24
const ARROW_EYE_OFFSET = 0.1

interface TrajectorySource {
  readonly entity: { readonly position: Vec3; readonly eyeHeight?: number }
  readonly world: Pick<Bot['world'], 'raycast'>
  hawkEye?: Pick<Bot['hawkEye'], 'getMasterGrade'>
}

// Use the package's CommonJS exports directly so Node and the test runner load the same shape.
const require = createRequire(import.meta.url)
const hawkEye = require('minecrafthawkeye') as {
  readonly default: (bot: TrajectorySource) => void
  readonly Weapons: { readonly bow: typeof Weapons.bow }
}

interface Aim {
  readonly yaw: number
  readonly pitch: number
}

interface AimTarget {
  readonly position: Vec3
  readonly velocity: Vec3
}

/** Steps the arrow until it crosses the target's horizontal distance, interpolating the final tick. */
function trace(origin: Vec3, target: Vec3, pitch: number): Vec3[] | undefined {
  const dx = target.x - origin.x
  const dz = target.z - origin.z
  const distance = Math.hypot(dx, dz)
  const horizontalSpeed = ARROW_SPEED * Math.cos(pitch)
  const velocity = new Vec3(
    (dx / distance) * horizontalSpeed,
    ARROW_SPEED * Math.sin(pitch),
    (dz / distance) * horizontalSpeed,
  )
  const points = [origin]
  let current = origin
  let covered = 0
  for (let tick = 0; tick < MAX_FLIGHT_TICKS; tick += 1) {
    const step = Math.hypot(velocity.x, velocity.z)
    if (covered + step >= distance) {
      points.push(current.plus(velocity.scaled((distance - covered) / step)))
      return points
    }
    current = current.plus(velocity)
    points.push(current)
    covered += step
    velocity.x *= AIR_DRAG
    velocity.y = velocity.y * AIR_DRAG - GRAVITY
    velocity.z *= AIR_DRAG
  }
  return undefined
}

function findLowPitch(origin: Vec3, target: Vec3, distance: number): number | undefined {
  let low = Math.atan2(target.y - origin.y, distance)
  let high = Math.min(low + MAX_PITCH_ADJUSTMENT, MAX_PITCH)
  const highest = trace(origin, target, high)?.at(-1)
  if (!highest || highest.y < target.y) return undefined
  for (let i = 0; i < SEARCH_STEPS; i += 1) {
    const mid = (low + high) / 2
    const final = trace(origin, target, mid)?.at(-1)
    if (!final || final.y < target.y) low = mid
    else high = mid
  }
  return high
}

function reachesTargetHeight(origin: Vec3, target: Vec3, pitch: number): boolean {
  return (trace(origin, target, pitch)?.at(-1)?.y ?? -Infinity) >= target.y
}

function refineHighPitch(origin: Vec3, target: Vec3, low: number, high: number): number {
  for (let i = 0; i < SEARCH_STEPS; i++) {
    const middle = (low + high) / 2
    if (reachesTargetHeight(origin, target, middle)) low = middle
    else high = middle
  }
  return low
}

function findHighPitch(origin: Vec3, target: Vec3): number | undefined {
  let high = MAX_HIGH_PITCH
  if (reachesTargetHeight(origin, target, high)) return undefined
  const step = (MAX_HIGH_PITCH - MIN_HIGH_PITCH) / HIGH_SCAN_STEPS
  // Bracket the descending arc from the steep end, including angles that take too long to reach the target.
  for (let i = 1; i <= HIGH_SCAN_STEPS; i++) {
    const low = MAX_HIGH_PITCH - step * i
    if (reachesTargetHeight(origin, target, low)) return refineHighPitch(origin, target, low, high)
    high = low
  }
}

function pathIsClear(bot: TrajectorySource, points: readonly Vec3[], target: Vec3): boolean {
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1]
    const to = points[i]
    if (!from || !to) continue
    const displacement = to.minus(from)
    const length = displacement.norm()
    if (length === 0) continue
    const hit = bot.world.raycast(from, displacement.scaled(1 / length), length)
    if (!hit) continue
    // The installed prismarine-world returns a block, while its raycast declaration describes an iterator hit.
    const block = hit as unknown as NonNullable<ReturnType<Bot['blockAt']>>
    return block.position.equals(target.floored())
  }
  return true
}

function verifiedAim(
  bot: TrajectorySource,
  origin: Vec3,
  target: Vec3,
  pitch: number | undefined,
): Aim | undefined {
  if (pitch === undefined) return undefined
  const points = trace(origin, target, pitch)
  if (!points || !pathIsClear(bot, points, target)) return undefined
  return { yaw: Math.atan2(origin.x - target.x, origin.z - target.z), pitch }
}

function aimStationary(bot: TrajectorySource, target: Vec3): Aim | undefined {
  const { position: feet, eyeHeight } = bot.entity
  if (typeof eyeHeight !== 'number' || !Number.isFinite(eyeHeight)) return undefined
  const origin = feet.offset(0, eyeHeight - ARROW_EYE_OFFSET, 0)
  const distance = Math.hypot(target.x - origin.x, target.z - origin.z)
  if (distance < MIN_HORIZONTAL_RANGE) return undefined
  return (
    verifiedAim(bot, origin, target, findLowPitch(origin, target, distance)) ??
    verifiedAim(bot, origin, target, findHighPitch(origin, target))
  )
}

function calculateAim(bot: TrajectorySource, { position, velocity }: AimTarget): Aim | undefined {
  const distance = bot.entity.position.distanceTo(position)
  if (distance > MAX_RANGE || !Number.isFinite(distance)) return undefined
  if (velocity.norm() === 0) return aimStationary(bot, position)
  hawkEye.default(bot)
  const grade = bot.hawkEye?.getMasterGrade({ position, isValid: true }, velocity, hawkEye.Weapons.bow)
  if (!grade || grade.blockInTrayect || !Number.isFinite(grade.yaw) || !Number.isFinite(grade.pitch))
    return undefined
  return { yaw: grade.yaw, pitch: grade.pitch }
}

/** Aims at a local target. Hawkeye is only used synchronously because it holds a module-global bot. */
export function aimBow(bot: Bot, target: AimTarget): Aim | undefined {
  return calculateAim(bot, target)
}

/** Checks a candidate stance using the same arcs and the bot's observed block geometry. */
export function previewBowAim(bot: Bot, target: AimTarget, feet: Vec3): Aim | undefined {
  // Mineflayer sets eyeHeight for player poses, but prismarine-entity's declaration omits it.
  const { eyeHeight } = bot.entity as TrajectorySource['entity']
  return calculateAim({ entity: { position: feet, eyeHeight }, world: bot.world }, target)
}
