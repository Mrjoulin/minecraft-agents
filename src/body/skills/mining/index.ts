// Mining skills: mine_block, branch_mine, dig_down_safe and fill_bucket. Registration adds only
// these four names; the body core owns the registry and executor.
import { z } from 'zod'
import type { BodyContext } from '../../context.js'
import type { SkillRegistry } from '../../skill-registry.js'
import { branchMine } from './branch-mine.js'
import { digDownSafe } from './dig-down-safe.js'
import { fillBucket } from './fill-bucket.js'
import { mineBlock } from './mine-block.js'

export { canHarvest, digAt, walkNear, walkTo, withDryMovements } from './dig.js'
export { isLiquid } from './blocks.js'
export { checkFooting } from './dig-down-safe.js'
export { tunnelFoot } from './tunnel.js'

const SECONDS_PER_BLOCK = 8
const SECONDS_PER_STAIR_STEP = 6
const MINING_OVERHEAD_SECONDS = 60
const SECONDS_PER_BUCKET = 20

const MineBlockArgs = z.object({
  block: z.string().min(1).max(64),
  count: z.number().int().min(1).max(64),
})

const BranchMineArgs = z.object({
  ore: z.enum(['coal', 'iron', 'gold', 'diamond']),
  y: z.number().int().min(-64).max(320).optional(),
  count: z.number().int().min(1).max(64),
})

const DigDownArgs = z.object({
  y: z.number().int().min(-64).max(320),
})

const FillBucketArgs = z.object({
  liquid: z.enum(['water', 'lava']),
})

/** Stair steps from the bot's feet down to `y`; none when `y` is absent or not below the bot. */
function stairSteps(ctx: BodyContext, y: number | undefined): number {
  return y === undefined ? 0 : Math.max(0, Math.floor(ctx.bot.entity.position.y) - y)
}

/** Registers the mining skills on the body's skill registry. */
export function registerMiningSkills(registry: SkillRegistry<BodyContext>) {
  return {
    mineBlock: registry.register({
      name: 'mine_block',
      description: 'Mine visible blocks of a named block and collect their drops',
      args: MineBlockArgs,
      preconditions: () => [],
      // The overhead covers a staircase dug to buried stone (A7): 8 s a block alone timed out first.
      estimate: (_, { count }) => ({ seconds: MINING_OVERHEAD_SECONDS + count * SECONDS_PER_BLOCK }),
      run: (ctx, args, signal) => mineBlock({ ...ctx, signal }, args),
    }),
    branchMine: registry.register({
      name: 'branch_mine',
      description: 'Descend to a layer and mine ore from a tunnel and its side probes',
      args: BranchMineArgs,
      preconditions: () => [],
      // The staircase down to the layer counts too (A7): without it every deep call timed out on the way down.
      estimate: (ctx, { count, y }) => ({
        seconds:
          stairSteps(ctx, y) * SECONDS_PER_STAIR_STEP + MINING_OVERHEAD_SECONDS + count * SECONDS_PER_BLOCK,
      }),
      run: (ctx, args, signal) => branchMine({ ...ctx, signal }, args),
    }),
    digDownSafe: registry.register({
      name: 'dig_down_safe',
      description: 'Dig a safe staircase down to a target height, avoiding lava and holes',
      args: DigDownArgs,
      preconditions: () => [],
      estimate: (ctx, { y }) => ({ seconds: Math.max(1, stairSteps(ctx, y)) * SECONDS_PER_STAIR_STEP }),
      run: (ctx, args, signal) => digDownSafe({ ...ctx, signal }, args.y),
    }),
    fillBucket: registry.register({
      name: 'fill_bucket',
      description: 'Fill an empty bucket from a nearby water or lava source',
      args: FillBucketArgs,
      preconditions: () => [],
      estimate: () => ({ seconds: SECONDS_PER_BUCKET }),
      run: (ctx, args, signal) => fillBucket({ ...ctx, signal }, args.liquid),
    }),
  }
}
