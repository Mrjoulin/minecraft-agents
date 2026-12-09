// mine_block: mine up to `count` visible blocks of a type, with the best available tool, and pick
// up their drops. Tool choice, matching and exposure rules are separate pure modules.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { countItems, type Block, type BodyContext } from '../../context.js'
import { blockPattern, dropPattern, minedAs } from './blocks.js'
import { digTowards } from './approach.js'
import { equipFor, collectBlock, walkNear, withDryMovements } from './dig.js'
import { findMatchingBlocks, findVisibleBlocks } from './search.js'

const MAX_COLLECT_FAILURES = 4
const PICKUP_RANGE = 1

export interface MineBlockArgs {
  readonly block: string
  readonly count: number
}

export interface MineBlockOut {
  readonly mined: number
  readonly collected: number
}

/** Mines visible blocks of `block`; returns typed failures for no tool, no target and no path. */
export async function mineBlock(ctx: BodyContext, args: MineBlockArgs): Promise<SkillResult<MineBlockOut>> {
  return withDryMovements(ctx, () => mineBlockInner(ctx, args))
}

async function mineBlockInner(ctx: BodyContext, args: MineBlockArgs): Promise<SkillResult<MineBlockOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  if (ctx.signal?.aborted) return failed('CANCELLED', 'Mining cancelled', took())
  if (!ctx.bot.registry.blocksByName[args.block]) {
    return failed('INTERNAL', `Unknown block type "${args.block}"`, took())
  }
  const tool = await equipFor(ctx, args.block)
  if (!tool.ok) return failed('NO_TOOL', tool.detail, took())

  // Cobblestone is mined as stone (stone drops it); the drops are counted under the name that was asked for.
  const source = minedAs(args.block)
  const pattern = blockPattern(source)
  const drops = dropPattern(source)
  const before = countItems(ctx.bot, drops)
  let mined = 0
  let failures = 0
  // A block the pathfinder could not reach is skipped for the rest of the call; otherwise the same
  // nearest block used up every allowed failure.
  const unreachable = new Set<string>()
  const reachable = (block: Block) => !unreachable.has(block.position.toString())
  for (;;) {
    const collected = countItems(ctx.bot, drops) - before
    if (collected >= args.count) return succeeded({ mined, collected }, took())
    if (ctx.signal?.aborted) return failed('CANCELLED', 'Mining cancelled', took())
    const target =
      findVisibleBlocks(ctx, pattern).find(reachable) ??
      (args.block.endsWith('_ore')
        ? undefined
        : findMatchingBlocks(ctx, pattern, { exposedOnly: false }).find(reachable))
    if (!target) {
      const via = source === args.block ? '' : ` (${args.block} is mined as ${source})`
      return failed('TARGET_GONE', `Found ${collected} of ${args.count} ${args.block}${via}`, took())
    }
    if ((await collectBlock(ctx, target)) || (await tunnelTo(ctx, target))) {
      mined += 1
      failures = 0
    } else {
      failures += 1
      unreachable.add(target.position.toString())
      if (failures >= MAX_COLLECT_FAILURES) {
        return failed('NO_PATH', `Could not reach more ${args.block} after ${mined} blocks`, took())
      }
    }
    const now = countItems(ctx.bot, drops) - before
    ctx.reportProgress?.({ collected: now, requested: args.count })
  }
}

/** The pathfinder could not reach the block (buried, or behind a ledge): dig a staircase to it and break it. */
async function tunnelTo(ctx: BodyContext, target: Block): Promise<boolean> {
  if ((await digTowards(ctx, target)) !== 'reached') return false
  // Walk onto the spot so the drop is picked up; the caller counts items, so a miss here is harmless.
  await walkNear(ctx, target.position, PICKUP_RANGE, 'mine_block pickup')
  return true
}
