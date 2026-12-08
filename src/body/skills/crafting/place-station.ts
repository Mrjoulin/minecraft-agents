// Setting a crafting table or a furnace down next to the agent, from the inventory.
import { Vec3 } from 'vec3'
import { withTimeout } from '../../../runtime/index.js'
import { noteBodyIssue, toVec3, type Block, type BodyContext } from '../../context.js'
import { goNear } from '../prototype/index.js'
import { equipItem } from '../survival/index.js'
import {
  pickPlacementSpot,
  spotAt,
  type Cell,
  type PlacementSpot,
  type PlacementWorld,
} from './placement-spot.js'

const PLACE_TIMEOUT_MS = 6_000
const APPEAR_TIMEOUT_MS = 2_000
const APPEAR_POLL_MS = 100
const UP = new Vec3(0, 1, 0)
/** How far to look for dry ground when no cell beside the agent takes a block (it stands in water). */
const DRY_GROUND_BLOCKS = 12
const DRY_GROUND_HEIGHTS = [0, 1, -1, 2, 3]
const DRY_GROUND_WALK_MS = 15_000
/** How close the agent stands to a requested cell before it places a block there. */
const WANTED_SPOT_REACH_BLOCKS = 3

const isAir = (name: string) => name === 'air' || name === 'cave_air' || name === 'void_air'
/** Plants and snow the server replaces when a block is placed into their cell (a meadow is full of them). */
const REPLACEABLE =
  /^(short_grass|tall_grass|fern|large_fern|dead_bush|snow|dandelion|poppy|blue_orchid|allium|azure_bluet|\w+_tulip|oxeye_daisy|cornflower|lily_of_the_valley)$/
const isOpen = (name: string) => isAir(name) || REPLACEABLE.test(name)

function worldOf(ctx: BodyContext): PlacementWorld {
  const blockAt = (cell: Cell) => ctx.bot.blockAt(toVec3(cell))
  return {
    isSolid: (cell) => blockAt(cell)?.boundingBox === 'block',
    isFree: (cell) => {
      const block = blockAt(cell)
      return block !== null && isOpen(block.name)
    },
  }
}

/** Waits for the server to confirm the block, because placement can return before the cache updates. */
async function waitForBlock(ctx: BodyContext, cell: Cell, name: string): Promise<Block | null> {
  const deadline = ctx.clock.now() + APPEAR_TIMEOUT_MS
  for (;;) {
    const block = ctx.bot.blockAt(toVec3(cell))
    if (block?.name === name) return block
    if (ctx.clock.now() >= deadline) return null
    await ctx.clock.sleep(APPEAR_POLL_MS)
  }
}

/** The requested cell as a spot, after walking close to it; null when it takes no block or is out of reach. */
async function reachWantedSpot(
  ctx: BodyContext,
  wanted: Cell,
  world: PlacementWorld,
): Promise<PlacementSpot | null> {
  const spot = spotAt(wanted, world)
  if (!spot) return null
  if (!(await goNear(ctx, spot.target, WANTED_SPOT_REACH_BLOCKS, DRY_GROUND_WALK_MS))) return null
  return spotAt(wanted, world)
}

/**
 * A spot beside the agent, or the `wanted` cell when it takes the block and can be reached; if there is
 * none (it stands in water), walks to dry ground nearby first.
 */
async function reachSpot(ctx: BodyContext, wanted?: Cell): Promise<PlacementSpot | null> {
  const world = worldOf(ctx)
  const feet = () => ctx.bot.entity.position.floored()
  const asked = wanted ? await reachWantedSpot(ctx, wanted, world) : null
  if (asked) return asked
  const near = pickPlacementSpot(feet(), world)
  if (near) return near
  const dry = pickPlacementSpot(feet(), world, DRY_GROUND_BLOCKS, DRY_GROUND_HEIGHTS)
  if (!dry) {
    noteBodyIssue(
      ctx,
      'place.spot',
      `no dry ground within ${DRY_GROUND_BLOCKS} blocks of ${feet().toString()}`,
    )
    return null
  }
  if (!(await goNear(ctx, dry.target, 2, DRY_GROUND_WALK_MS))) {
    noteBodyIssue(ctx, 'place.spot', `could not walk to dry ground at ${toVec3(dry.target).toString()}`)
    return null
  }
  return pickPlacementSpot(feet(), world)
}

/**
 * Places one carried block called `name` on the ground beside the agent (or in the `wanted` cell when that
 * works); null when nothing was placed.
 */
export async function placeFromInventory(
  ctx: BodyContext,
  name: string,
  wanted?: Cell,
): Promise<Block | null> {
  const { bot } = ctx
  const item = bot.inventory.items().find((held) => held.name === name)
  if (!item) return null
  const spot = await reachSpot(ctx, wanted)
  if (!spot) return null
  const reference = bot.blockAt(toVec3(spot.reference))
  if (!reference) return null
  bot.pathfinder.setGoal(null)
  ctx.signal?.throwIfAborted()
  await equipItem(bot, item, 'hand')
  await withTimeout(bot.placeBlock(reference, UP), PLACE_TIMEOUT_MS, `place ${name}`)
  return waitForBlock(ctx, spot.target, name)
}
