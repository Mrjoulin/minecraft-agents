import type { PartiallyComputedPath } from 'mineflayer-pathfinder'
import { Vec3 } from 'vec3'
import { succeeded } from '../../../contracts/index.js'
import { position, type Position } from '../../../runtime/index.js'
import { toPosition, toVec3, type BodyContext } from '../../context.js'
import { goNear } from '../prototype/index.js'
import { avoidsDragonBreath, inDragonBreath, observeDragonBreath } from './dragon-breath.js'
import { inspectEndFooting } from './end-footing.js'
import { hasVerifiedEndStance } from './end-walk-step.js'

const MAX_HORIZONTAL_DISTANCE = 3
const MAX_LEVEL_CHANGE = 1
const MIN_APPROACH_GAIN = 0.25
const APPROACH_LIMIT_MS = 1_500
const HALFWAY = 0.5
const AIR = new Set(['air', 'cave_air', 'void_air'])
const UNSAFE_FLOOR = new Set(['ice', 'packed_ice', 'frosted_ice', 'blue_ice', 'slime_block', 'magma_block'])
const OFFSETS = [-3, -2, -1, 0, 1, 2, 3]
const LEVELS = [0, 1, -1]
const APPROACH_OFFSETS = OFFSETS.flatMap((x) => OFFSETS.flatMap((z) => LEVELS.map((y) => ({ x, y, z }))))

type Bot = BodyContext['bot']

function safeLocalFooting(bot: Bot, origin: Vec3, feet: Vec3): boolean {
  if (
    Math.hypot(feet.x - origin.x, feet.z - origin.z) > MAX_HORIZONTAL_DISTANCE ||
    Math.abs(feet.y - Math.round(origin.y)) > MAX_LEVEL_CHANGE ||
    inspectEndFooting(bot, feet, feet) !== 'supported'
  )
    return false
  const cell = feet.floored()
  const floor = bot.blockAt(cell.offset(0, -1, 0))
  const lower = bot.blockAt(cell)
  const upper = bot.blockAt(cell.offset(0, 1, 0))
  return (
    floor !== null &&
    !UNSAFE_FLOOR.has(floor.name) &&
    lower !== null &&
    AIR.has(lower.name) &&
    upper !== null &&
    AIR.has(upper.name) &&
    !inDragonBreath(feet, observeDragonBreath(bot, feet.y))
  )
}

function closerStance(bot: Bot, origin: Vec3, target: Vec3): Vec3 | undefined {
  const cell = origin.floored()
  let best: Vec3 | undefined
  let bestDistance = origin.distanceTo(target) - MIN_APPROACH_GAIN
  for (const { x, y, z } of APPROACH_OFFSETS) {
    const feet = cell.offset(x + HALFWAY, y, z + HALFWAY)
    const distance = feet.distanceTo(target)
    if (distance > bestDistance || feet.floored().equals(cell) || !safeLocalFooting(bot, origin, feet))
      continue
    best = feet
    bestDistance = distance
  }
  return best
}

function safeRoute(bot: Bot, origin: Vec3, { path }: PartiallyComputedPath): boolean {
  let from = bot.entity.position
  for (const move of path) {
    const to = new Vec3(move.x, move.y, move.z)
    if (move.parkour || move.toBreak.length || move.toPlace.length || !safeLocalFooting(bot, origin, to))
      return false
    if (Math.abs(to.y - from.y) > MAX_LEVEL_CHANGE) return false
    const clouds = [...observeDragonBreath(bot, from.y), ...observeDragonBreath(bot, to.y)]
    if (clouds.length && !avoidsDragonBreath(from, to, clouds)) return false
    from = to
  }
  return true
}

/** Attempts one verified local elevation change towards the selected dragon point. */
export async function approachDragonTerrain(ctx: BodyContext, point: Position, signal: AbortSignal) {
  const { bot } = ctx
  if (signal.aborted || !hasVerifiedEndStance(bot, inspectEndFooting)) return
  const origin = bot.entity.position.clone()
  const target = toVec3(point)
  if (![target.x, target.y, target.z].every(Number.isFinite)) return
  const stance = closerStance(bot, origin, target)
  if (!stance) return

  const unsafe = new AbortController()
  const active = AbortSignal.any([signal, unsafe.signal])
  let owner: typeof bot.pathfinder.goal = null
  const checkPath = (result: PartiallyComputedPath) => {
    if (!owner || bot.pathfinder.goal !== owner || safeRoute(bot, origin, result)) return
    // Pathfinder consumes the emitted array after notifying listeners, even after its goal is cleared.
    result.path.length = 0
    unsafe.abort()
  }
  bot.on('path_update', checkPath)
  try {
    const moving = goNear({ ...ctx, signal: active }, stance.floored(), 0, APPROACH_LIMIT_MS)
    owner = bot.pathfinder.goal
    if (!(await moving) || active.aborted) return
    const feet = bot.entity.position
    if (feet.distanceTo(target) > origin.distanceTo(target) - MIN_APPROACH_GAIN) return
    if (bot.game.dimension !== 'the_end' || !bot.entity.onGround || !safeLocalFooting(bot, origin, feet))
      return
    return succeeded({ position: toPosition(feet) }, 0)
  } finally {
    bot.off('path_update', checkPath)
  }
}

/** Tries the same-level diagonal and side steps beside a blocked direct approach. */
export function findSupportedDetour(from: Position, to: Position, usable: (position: Position) => boolean) {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const left = position(from.x + (dx - dz) * Math.SQRT1_2, from.y, from.z + (dz + dx) * Math.SQRT1_2)
  const right = position(from.x + (dx + dz) * Math.SQRT1_2, from.y, from.z + (dz - dx) * Math.SQRT1_2)
  const leftSide = position(from.x - dz, from.y, from.z + dx)
  const rightSide = position(from.x + dz, from.y, from.z - dx)
  return [left, right, leftSide, rightSide].find(usable)
}
