// Setting a crafting table or a furnace down next to the agent, from the inventory.
import { Vec3 } from 'vec3'
import { withTimeout } from '../../../runtime/index.js'
import { toVec3, type Block, type BodyContext } from '../../context.js'
import { equipItem } from '../survival/index.js'
import { pickPlacementSpot, type Cell, type PlacementWorld } from './placement-spot.js'

const PLACE_TIMEOUT_MS = 6_000
const APPEAR_TIMEOUT_MS = 2_000
const APPEAR_POLL_MS = 100
const UP = new Vec3(0, 1, 0)

const isAir = (name: string) => name === 'air' || name === 'cave_air' || name === 'void_air'

function worldOf(ctx: BodyContext): PlacementWorld {
  const blockAt = (cell: Cell) => ctx.bot.blockAt(toVec3(cell))
  return {
    isSolid: (cell) => blockAt(cell)?.boundingBox === 'block',
    isFree: (cell) => {
      const block = blockAt(cell)
      return block !== null && isAir(block.name)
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

/** Places one carried block called `name` on the ground beside the agent; null when nothing was placed. */
export async function placeFromInventory(ctx: BodyContext, name: string): Promise<Block | null> {
  const { bot } = ctx
  const item = bot.inventory.items().find((held) => held.name === name)
  if (!item) return null
  const spot = pickPlacementSpot(bot.entity.position.floored(), worldOf(ctx))
  if (!spot) return null
  const reference = bot.blockAt(toVec3(spot.reference))
  if (!reference) return null
  bot.pathfinder.setGoal(null)
  ctx.signal?.throwIfAborted()
  await equipItem(bot, item, 'hand')
  await withTimeout(bot.placeBlock(reference, UP), PLACE_TIMEOUT_MS, `place ${name}`)
  return waitForBlock(ctx, spot.target, name)
}
