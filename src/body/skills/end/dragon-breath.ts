import { position, type Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { END_STEP_BRAKING_SPACE, END_STEP_CORRIDOR_TOLERANCE } from './end-walk-step.js'

type Bot = BodyContext['bot']
interface BreathCloud {
  readonly center: Position
  readonly radius: number
}

const DEFAULT_CLOUD_RADIUS = 3
const MAX_CLOUD_RADIUS = 32
const MAX_ADDITIONAL_EXPOSURE = 0.12
const MIN_FALLBACK_CLEARANCE_GAIN = 0.25
const RETREAT_LENGTHS = [1, 0.5]
const RETREAT_DIRECTIONS = [
  [1, 0],
  [Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [0, 1],
  [0, -1],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [-1, 0],
] as const

export function observeDragonBreath(bot: Bot): BreathCloud[] {
  const keys = bot.registry.entitiesByName.area_effect_cloud?.metadataKeys
  const particleSlot = keys?.indexOf('particle') ?? -1
  const radiusSlot = keys?.indexOf('radius') ?? -1
  if (particleSlot < 0 || radiusSlot < 0) return []
  const clouds: BreathCloud[] = []
  const playerY = bot.entity.position.y
  const playerTop = playerY + bot.entity.height
  for (const entity of Object.values(bot.entities)) {
    if (!entity.isValid || entity.name !== 'area_effect_cloud') continue
    const { x, y, z } = entity.position
    if (![x, y, z].every(Number.isFinite)) continue
    if (!(playerY < y + entity.height && playerTop > y)) continue
    const particle: unknown = entity.metadata[particleSlot]
    if (!particle || typeof particle !== 'object' || !('type' in particle)) continue
    if (particle.type !== 'dragon_breath') continue
    // Vanilla omits unchanged metadata, including a fireball cloud's initial radius of three.
    const radius: unknown = entity.metadata[radiusSlot] ?? DEFAULT_CLOUD_RADIUS
    if (typeof radius === 'number' && radius > 0 && radius <= MAX_CLOUD_RADIUS)
      clouds.push({ center: position(x, y, z), radius })
  }
  return clouds
}

function clearance(at: Position, { center, radius }: BreathCloud): number {
  return Math.hypot(at.x - center.x, at.z - center.z) - radius
}

export function inDragonBreath(at: Position, clouds: readonly BreathCloud[]): boolean {
  return clouds.some((cloud) => clearance(at, cloud) <= 0)
}

type PathMode = 'avoid' | 'retreat' | 'bounded-retreat'

/** Includes the movement writer's possible coast and lateral drift. */
function allowsBreathPath(
  from: Position,
  to: Position,
  clouds: readonly BreathCloud[],
  mode: PathMode,
): boolean {
  const length = Math.hypot(to.x - from.x, to.z - from.z)
  const dx = (to.x - from.x) / length
  const dz = (to.z - from.z) / length
  const startingExposure =
    mode === 'retreat' ? Math.min(0, ...clouds.map((cloud) => clearance(from, cloud))) : 0
  return clouds.every(({ center, radius }) => {
    const x = center.x - from.x
    const z = center.z - from.z
    const along = x * dx + z * dz
    const closest = Math.max(0, Math.min(along, length + END_STEP_BRAKING_SPACE))
    const closestDistance = Math.hypot(x - dx * closest, z - dz * closest)
    const startingDistance = Math.hypot(x, z)
    if (mode === 'avoid' || startingDistance > radius)
      return closestDistance - radius > END_STEP_CORRIDOR_TOLERANCE
    if (mode === 'retreat') return closestDistance - radius >= startingExposure
    // A lower bound on distance to each covering cloud, even at maximum lateral drift.
    const minimumDistance = Math.max(0, closestDistance - END_STEP_CORRIDOR_TOLERANCE)
    return minimumDistance >= Math.max(0, startingDistance - MAX_ADDITIONAL_EXPOSURE)
  })
}

/** Verifies clearance for an ordinary step or retreat from an observed cloud. */
export function avoidsDragonBreath(
  from: Position,
  to: Position,
  clouds: readonly BreathCloud[],
  retreating = false,
): boolean {
  return allowsBreathPath(from, to, clouds, retreating ? 'retreat' : 'avoid')
}

function chooseSupportedRetreat(
  from: Position,
  clouds: readonly BreathCloud[],
  hasFooting: (to: Position) => boolean,
  mode: Exclude<PathMode, 'avoid'>,
): Position | undefined {
  const covering = clouds.filter((cloud) => clearance(from, cloud) <= 0)
  const worstClearance = (at: Position) => Math.min(...covering.map((cloud) => clearance(at, cloud)))
  const startingClearance = worstClearance(from)
  const requiredGain = mode === 'bounded-retreat' ? MIN_FALLBACK_CLEARANCE_GAIN : 0
  let best: Position | undefined
  let bestClearance = startingClearance
  for (const length of RETREAT_LENGTHS) {
    for (const [dx, dz] of RETREAT_DIRECTIONS) {
      const to = position(from.x + dx * length, from.y, from.z + dz * length)
      const margin = worstClearance(to)
      if (margin <= bestClearance || margin - startingClearance < requiredGain) continue
      if (!allowsBreathPath(from, to, clouds, mode) || !hasFooting(to)) continue
      best = to
      bestClearance = margin
    }
  }
  return best
}

/** Prefers a strict retreat and bounds extra exposure when it is the only supported way out. */
export function chooseBreathRetreat(
  from: Position,
  clouds: readonly BreathCloud[],
  hasFooting: (to: Position) => boolean,
): Position | undefined {
  return (
    chooseSupportedRetreat(from, clouds, hasFooting, 'retreat') ??
    chooseSupportedRetreat(from, clouds, hasFooting, 'bounded-retreat')
  )
}

export async function interruptForDragonBreath<T>(
  bot: Bot,
  signal: AbortSignal,
  act: (signal: AbortSignal) => Promise<T>,
): Promise<T | 'breath'> {
  const stop = new AbortController()
  const check = () => {
    if (inDragonBreath(bot.entity.position, observeDragonBreath(bot))) stop.abort()
  }
  const onUpdate = (entity: Bot['entity']) => {
    if (entity.name === 'area_effect_cloud') check()
  }
  bot.on('physicsTick', check).on('entityUpdate', onUpdate)
  try {
    const result = await act(AbortSignal.any([signal, stop.signal]))
    return stop.signal.aborted ? 'breath' : result
  } catch (error) {
    if (stop.signal.aborted) return 'breath'
    throw error
  } finally {
    bot.off('physicsTick', check).off('entityUpdate', onUpdate)
  }
}
