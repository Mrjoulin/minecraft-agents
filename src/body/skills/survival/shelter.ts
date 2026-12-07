import pathfinderPkg, { type Move } from 'mineflayer-pathfinder'
import { Vec3 } from 'vec3'
import type { Block, BodyContext } from '../../context.js'
import { safeFooting, walkTo } from './flee.js'

const DIRECTIONS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const
const COVERED_SIDES = 3
const REFUGE_RANGE_BLOCKS = 6
const MAX_WALKS = 2
const MAX_DROP_TO_SUPPORT = 2
const MAX_BUILD_HEIGHT_CHANGE = 1
const HEADROOM = 2

type Bot = BodyContext['bot']
type ShelterOutcome = 'sheltered' | 'blocked' | 'interrupted'
type SiteOutcome = Vec3 | Exclude<ShelterOutcome, 'sheltered'>
interface RefugeSearch {
  readonly sites: readonly Vec3[]
  readonly usable: (foot: Vec3) => boolean
  readonly constructionOrigin?: Vec3
}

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

/** Lists local feet positions, nearest first, with optional one-block height changes. */
export function nearbyRefugeSites(start: Vec3, allowHeightChange = false): Vec3[] {
  const origin = start.floored()
  const found: Vec3[] = []
  const heights = allowHeightChange ? [0, -MAX_BUILD_HEIGHT_CHANGE, MAX_BUILD_HEIGHT_CHANGE] : [0]
  for (let x = -REFUGE_RANGE_BLOCKS; x <= REFUGE_RANGE_BLOCKS; x += 1) {
    for (let z = -REFUGE_RANGE_BLOCKS; z <= REFUGE_RANGE_BLOCKS; z += 1) {
      if (Math.hypot(x, z) > REFUGE_RANGE_BLOCKS) continue
      found.push(...heights.map((height) => origin.offset(x, height, z)))
    }
  }
  return found.sort((a, b) => a.distanceSquared(start) - b.distanceSquared(start))
}

class RefugeMovements extends pathfinderPkg.Movements {
  constructor(
    bot: Bot,
    private readonly constructionOrigin?: Vec3,
  ) {
    super(bot)
    this.canDig = false
    this.canOpenDoors = false
    this.allowParkour = false
    this.allow1by1towers = false
    this.scafoldingBlocks = []
    this.maxDropDown = MAX_DROP_TO_SUPPORT
    this.infiniteLiquidDropdownDistance = false
    if (constructionOrigin) this.allowSprinting = false
  }

  override getNeighbors(node: Move): Move[] {
    const neighbors = super.getNeighbors(node)
    const origin = this.constructionOrigin
    if (!origin) return neighbors
    return neighbors.filter(({ x, y, z }) => {
      return (
        Math.hypot(x - origin.x, z - origin.z) <= REFUGE_RANGE_BLOCKS &&
        Math.abs(y - origin.y) <= MAX_BUILD_HEIGHT_CHANGE &&
        Math.abs(y - node.y) <= MAX_BUILD_HEIGHT_CHANGE &&
        safeFooting(this.bot, new Vec3(x, y, z))
      )
    })
  }
}

/** Attempts a bounded walk to observed refuge terrain and checks the chosen site on arrival. */
export async function reachRefugeSite(
  ctx: BodyContext,
  { sites, usable, constructionOrigin }: RefugeSearch,
  signal: AbortSignal,
): Promise<SiteOutcome> {
  const { bot } = ctx
  const goalAvailable = () => bot.pathfinder.goal === null
  if (!goalAvailable()) return 'interrupted'
  const candidates: Vec3[] = []
  for (const foot of sites) {
    if (usable(foot)) candidates.push(foot)
    if (candidates.length === MAX_WALKS) break
  }
  if (candidates.length === 0) return 'blocked'

  const original = bot.pathfinder.movements
  const movement = new RefugeMovements(bot, constructionOrigin)
  signal.throwIfAborted()
  bot.pathfinder.setMovements(movement)
  try {
    for (const foot of candidates) {
      if (!goalAvailable()) return 'interrupted'
      if (!usable(foot)) continue
      const outcome = await walkTo(ctx, foot, signal)
      if (outcome === 'interrupted' || !goalAvailable()) return 'interrupted'
      if (outcome === 'reached' && bot.entity.position.floored().equals(foot) && usable(foot)) return foot
    }
    return 'blocked'
  } finally {
    if (bot.pathfinder.movements === movement) bot.pathfinder.setMovements(original)
  }
}

/** Holds observed cover or walks a short route without digging or placing blocks. */
export async function reachShelter(ctx: BodyContext, signal: AbortSignal): Promise<ShelterOutcome> {
  const { bot } = ctx
  const start = bot.entity.position
  if (isSheltered(bot, start.floored())) return 'sheltered'
  const search = { sites: nearbyRefugeSites(start), usable: (foot: Vec3) => isSheltered(bot, foot) }
  const result = await reachRefugeSite(ctx, search, signal)
  return typeof result === 'string' ? result : 'sheltered'
}
