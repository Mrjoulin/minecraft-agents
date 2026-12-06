import pathfinderPkg from 'mineflayer-pathfinder'
import type { Vec3 } from 'vec3'
import type { Block, BodyContext } from '../../context.js'
import { safeFooting, walkTo } from './flee.js'

const DIRECTIONS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const
const COVERED_SIDES = 3
const SEARCH_RANGE_BLOCKS = 6
const MAX_WALKS = 2
const MAX_DROP_TO_SUPPORT = 2
const HEADROOM = 2

type Bot = BodyContext['bot']
type ShelterOutcome = 'sheltered' | 'blocked' | 'interrupted'

export function fullBlock(block: Block | null): boolean {
  return (
    block?.boundingBox === 'block' &&
    block.shapes.some(
      ([x0, y0, z0, x1, y1, z1]) => x0 === 0 && y0 === 0 && z0 === 0 && x1 === 1 && y1 === 1 && z1 === 1,
    )
  )
}

/** Checks support, clear headroom, a full roof and three full walls in observed terrain. */
export function isSheltered(bot: Bot, foot: Vec3): boolean {
  if (!safeFooting(bot, foot) || !fullBlock(bot.blockAt(foot.offset(0, HEADROOM, 0)))) return false
  const solidWall = ([dx, dz]: (typeof DIRECTIONS)[number]) =>
    fullBlock(bot.blockAt(foot.offset(dx, 0, dz))) && fullBlock(bot.blockAt(foot.offset(dx, 1, dz)))
  return DIRECTIONS.filter(solidWall).length >= COVERED_SIDES
}

function shelters(bot: Bot): Vec3[] {
  const start = bot.entity.position
  const origin = start.floored()
  const found: Vec3[] = []
  for (let x = -SEARCH_RANGE_BLOCKS; x <= SEARCH_RANGE_BLOCKS; x += 1) {
    for (let z = -SEARCH_RANGE_BLOCKS; z <= SEARCH_RANGE_BLOCKS; z += 1) {
      const foot = origin.offset(x, 0, z)
      if (Math.hypot(x, z) <= SEARCH_RANGE_BLOCKS && isSheltered(bot, foot)) found.push(foot)
    }
  }
  return found.sort((a, b) => a.distanceSquared(start) - b.distanceSquared(start))
}

/** Holds known cover or walks a short route that cannot dig, place blocks, or replace someone else's goal. */
export async function reachShelter(ctx: BodyContext, signal: AbortSignal): Promise<ShelterOutcome> {
  const { bot } = ctx
  if (isSheltered(bot, bot.entity.position.floored())) return 'sheltered'
  if (bot.pathfinder.goal !== null) return 'interrupted'
  const candidates = shelters(bot).slice(0, MAX_WALKS)
  if (!candidates.length) return 'blocked'

  const original = bot.pathfinder.movements
  const movement = new pathfinderPkg.Movements(bot)
  movement.canDig = false
  movement.canOpenDoors = false
  movement.allowParkour = false
  movement.allow1by1towers = false
  movement.scafoldingBlocks = []
  movement.maxDropDown = MAX_DROP_TO_SUPPORT
  movement.infiniteLiquidDropdownDistance = false
  signal.throwIfAborted()
  bot.pathfinder.setMovements(movement)
  try {
    for (const foot of candidates) {
      if (!isSheltered(bot, foot)) continue
      const outcome = await walkTo(ctx, foot, signal)
      if (outcome === 'interrupted') return outcome
      if (outcome === 'reached' && bot.entity.position.floored().equals(foot) && isSheltered(bot, foot)) {
        return 'sheltered'
      }
    }
    return 'blocked'
  } finally {
    if (bot.pathfinder.movements === movement) bot.pathfinder.setMovements(original)
  }
}
