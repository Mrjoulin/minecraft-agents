import type { CollectOptions } from '../contracts/index.js'
import { LOGS, NATURAL_LOG } from '../knowledge/index.js'
import { withTimeout } from '../runtime/index.js'
import {
  countItems,
  type Block,
  noteBodyIssue,
  SKILL_TIMEOUT_MS,
  toVec3,
  type BodyContext,
} from './context.js'

const LOG_SEARCH_RADIUS = 48
const LOG_SEARCH_COUNT = 80
const MAX_LOG_HEIGHT_ABOVE_FEET = 2
const MAX_COLLECT_FAILURES = 4

function findReachableLog(ctx: BodyContext, options: CollectOptions): Block | null {
  const { bot } = ctx
  const feetY = bot.entity.position.y
  // Only logs at or above feet level: digging below the feet left bots stuck in pits.
  const candidates = bot
    .findBlocks({
      matching: (b) => NATURAL_LOG.test(b.name),
      maxDistance: LOG_SEARCH_RADIUS,
      count: LOG_SEARCH_COUNT,
    })
    .filter((p) => p.y <= feetY + MAX_LOG_HEIGHT_ABOVE_FEET && p.y >= Math.floor(feetY))
  // Prefer logs near the assigned area so workers spread out; fall back to the nearest one.
  const anchor = options.anchor ? toVec3(options.anchor) : null
  const ranked = anchor
    ? [...candidates].sort((a, b) => a.distanceTo(anchor) - b.distanceTo(anchor))
    : candidates
  return ranked[0] ? bot.blockAt(ranked[0]) : null
}

async function collectOne(ctx: BodyContext, block: Block): Promise<boolean> {
  try {
    await withTimeout(
      ctx.bot.collectBlock.collect(block, { ignoreNoPath: true }),
      SKILL_TIMEOUT_MS,
      'collect',
    )
    return true
  } catch (err) {
    noteBodyIssue(ctx, 'collect', err)
    // A timed-out collect keeps running inside the plugin and would hijack later walks: cancel it.
    await ctx.bot.collectBlock.cancelTask().catch((cancelErr: unknown) => {
      noteBodyIssue(ctx, 'collect.cancel', cancelErr)
    })
    ctx.bot.pathfinder.setGoal(null)
    return false
  }
}

/** Collects up to `n` logs; `shouldStop` is checked between logs. Returns the number gathered. */
export async function collectLogs(
  ctx: BodyContext,
  n: number,
  options: CollectOptions = {},
): Promise<number> {
  const before = countItems(ctx.bot, LOGS)
  const shouldStop = options.shouldStop ?? (() => false)
  let failures = 0
  while (countItems(ctx.bot, LOGS) - before < n && failures < MAX_COLLECT_FAILURES) {
    if (shouldStop()) break
    const block = findReachableLog(ctx, options)
    if (!block) break
    if (!(await collectOne(ctx, block))) failures += 1
  }
  return countItems(ctx.bot, LOGS) - before
}
