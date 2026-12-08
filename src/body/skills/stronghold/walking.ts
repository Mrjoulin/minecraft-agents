// Movement rules inside a stronghold: stay out of liquids, and never break a block that releases silverfish.
import type { BodyContext } from '../../context.js'
import { walkNear, withDryMovements } from '../mining/index.js'
import type { Position } from '../../../runtime/index.js'

const INFESTED_BLOCKS = /^infested_/

/** Runs `run` with infested blocks off the pathfinder's list of blocks it may dig through. */
async function withoutInfestedDigging<T>(ctx: BodyContext, run: () => Promise<T>): Promise<T> {
  const forbidden = ctx.bot.pathfinder.movements.blocksCantBreak
  const added = ctx.bot.registry.blocksArray
    .filter(({ name, id }) => INFESTED_BLOCKS.test(name) && !forbidden.has(id))
    .map(({ id }) => id)
  added.forEach((id) => forbidden.add(id))
  try {
    return await run()
  } finally {
    added.forEach((id) => forbidden.delete(id))
  }
}

/** One walk towards `target` that digs through ordinary stone but not through lava, water or silverfish blocks. */
export function walkInStronghold(
  ctx: BodyContext,
  target: Position,
  rangeBlocks: number,
  label: string,
): Promise<boolean> {
  return withDryMovements(ctx, () =>
    withoutInfestedDigging(ctx, () => walkNear(ctx, target, rangeBlocks, label)),
  )
}
