// Finds ore/stone blocks the bot can actually see: exposed faces only, nearest first. This avoids
// the x-ray effect of searching every loaded chunk for hidden ores.
import type { Block, BodyContext } from '../../context.js'
import { noteBodyIssue } from '../../context.js'
import { isExposed } from './blocks.js'

const MINING_SEARCH_RADIUS = 32
const MINING_SEARCH_COUNT = 64

export function findVisibleBlocks(
  ctx: BodyContext,
  pattern: RegExp,
  maxDistance = MINING_SEARCH_RADIUS,
  count = MINING_SEARCH_COUNT,
): Block[] {
  return findMatchingBlocks(ctx, pattern, { exposedOnly: true, maxDistance, count })
}

interface FindOptions {
  readonly exposedOnly?: boolean
  readonly maxDistance?: number
  readonly count?: number
}

/** Like findVisibleBlocks, but can include hidden blocks for stone/logs the bot is digging into. */
export function findMatchingBlocks(ctx: BodyContext, pattern: RegExp, options: FindOptions = {}): Block[] {
  const { exposedOnly = true, maxDistance = MINING_SEARCH_RADIUS, count = MINING_SEARCH_COUNT } = options
  let positions
  try {
    positions = ctx.bot.findBlocks({
      matching: (block) => pattern.test(block.name),
      maxDistance,
      count,
    })
  } catch (err) {
    noteBodyIssue(ctx, 'mining.find', err)
    return []
  }
  const here = ctx.bot.entity.position
  return positions
    .map((position) => ctx.bot.blockAt(position))
    .filter(
      (block): block is Block =>
        block !== null &&
        pattern.test(block.name) &&
        (!exposedOnly || isExposed(block, (pos) => ctx.bot.blockAt(pos))),
    )
    .sort((left, right) => left.position.distanceTo(here) - right.position.distanceTo(here))
}
