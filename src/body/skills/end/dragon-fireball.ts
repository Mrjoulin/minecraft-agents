import { position, type Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'

const LOOKAHEAD_TICKS = 24
// Vanilla can center a fireball cloud on a living entity within four blocks of impact.
const FIREBALL_DANGER_RANGE = 4
const DODGE_LENGTHS = [1, 0.5]
const DODGE_DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
] as const

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type FireballPath = { readonly start: Position; readonly end: Position }
export const FIREBALL_INTERRUPTION = Symbol('incoming dragon fireball')

function isDragonFireball(entity: Entity): boolean {
  return entity.isValid && entity.name === 'dragon_fireball'
}

/** Predicts only near-term approaches from positions and velocities already received by the bot. */
export function observeIncomingFireballs(bot: Bot): FireballPath[] {
  const { position: feet, height } = bot.entity
  const center = feet.offset(0, height / 2, 0)
  const paths: FireballPath[] = []
  for (const entity of Object.values(bot.entities)) {
    if (!isDragonFireball(entity)) continue
    const { velocity, position: start } = entity
    const time = center.minus(start).dot(velocity) / velocity.dot(velocity)
    if (!Number.isFinite(time) || time <= 0 || time > LOOKAHEAD_TICKS) continue
    if (!(start.plus(velocity.scaled(time)).distanceTo(center) <= FIREBALL_DANGER_RANGE)) continue
    paths.push({ start: toPosition(start), end: toPosition(start.plus(velocity.scaled(LOOKAHEAD_TICKS))) })
  }
  return paths
}

function distanceFromPath(at: Position, { start, end }: FireballPath): number {
  const x = at.x - start.x
  const z = at.z - start.z
  const dx = end.x - start.x
  const dz = end.z - start.z
  const lengthSquared = dx * dx + dz * dz
  const fraction = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, (x * dx + z * dz) / lengthSquared))
  return Math.hypot(x - dx * fraction, z - dz * fraction)
}

/** Chooses a supported step that increases clearance from the forecast projectile paths. */
export function chooseFireballDodge(
  from: Position,
  paths: readonly FireballPath[],
  usable: (to: Position) => boolean,
): Position | undefined {
  const clearance = (at: Position) => Math.min(...paths.map((path) => distanceFromPath(at, path)))
  let best: Position | undefined
  let bestClearance = clearance(from)
  for (const length of DODGE_LENGTHS) {
    for (const [dx, dz] of DODGE_DIRECTIONS) {
      const to = position(from.x + dx * length, from.y, from.z + dz * length)
      const margin = clearance(to)
      if (margin <= bestClearance || !usable(to)) continue
      best = to
      bestClearance = margin
    }
  }
  return best
}

/** Cancels a draw or an approach and lets that action release its own controls before dodging. */
export async function interruptForFireball<T>(
  bot: Bot,
  signal: AbortSignal,
  act: (signal: AbortSignal) => Promise<T>,
): Promise<T | typeof FIREBALL_INTERRUPTION> {
  const stop = new AbortController()
  const interrupted = () => stop.signal.aborted
  const check = () => {
    if (observeIncomingFireballs(bot).length > 0) stop.abort()
  }
  const onMoved = (entity: Entity) => {
    if (isDragonFireball(entity)) check()
  }
  bot.on('physicsTick', check).on('entityMoved', onMoved)
  try {
    check()
    if (interrupted()) return FIREBALL_INTERRUPTION
    const result = await act(AbortSignal.any([signal, stop.signal]))
    return interrupted() ? FIREBALL_INTERRUPTION : result
  } catch (error) {
    if (interrupted()) return FIREBALL_INTERRUPTION
    throw error
  } finally {
    bot.off('physicsTick', check).off('entityMoved', onMoved)
  }
}
