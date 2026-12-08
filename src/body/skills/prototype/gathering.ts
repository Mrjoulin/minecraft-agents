import type { CollectOptions } from '../../../contracts/index.js'
import { LOGS, NATURAL_LOG } from '../../../knowledge/index.js'
import { withTimeout } from '../../../runtime/index.js'
import {
  countItems,
  type Block,
  noteBodyIssue,
  SKILL_TIMEOUT_MS,
  toVec3,
  type BodyContext,
} from '../../context.js'
import { awaitAbortable } from './abortable.js'

const LOG_SEARCH_RADIUS = 48
const LOG_SEARCH_COUNT = 80
const MAX_LOG_HEIGHT_ABOVE_FEET = 2
const MAX_COLLECT_FAILURES = 4
const COLLECT_CLEANUP_TIMEOUT_MS = 3000

const positionKey = (p: { x: number; y: number; z: number }) => `${p.x},${p.y},${p.z}`

/** The log to go for next: never one that already had no path in this call (`unreachable`). */
function findReachableLog(
  ctx: BodyContext,
  options: CollectOptions,
  unreachable: ReadonlySet<string>,
): Block | null {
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
    .filter((p) => !unreachable.has(positionKey(p)))
  // Prefer logs near the assigned area so workers spread out; fall back to the nearest one.
  const anchor = options.anchor ? toVec3(options.anchor) : null
  const ranked = anchor
    ? [...candidates].sort((a, b) => a.distanceTo(anchor) - b.distanceTo(anchor))
    : candidates
  return ranked[0] ? bot.blockAt(ranked[0]) : null
}

async function cancelCollect(ctx: BodyContext): Promise<void> {
  const { bot } = ctx
  try {
    // Cancel first so the plugin registers its finish listener, then clear the stop latch now.
    const cancelling = bot.collectBlock.cancelTask()
    bot.pathfinder.setGoal(null)
    bot.stopDigging()
    await withTimeout(cancelling, COLLECT_CLEANUP_TIMEOUT_MS, 'collect.cancel')
  } catch (err) {
    noteBodyIssue(ctx, 'collect.cancel', err)
  }
}

async function collectOne(ctx: BodyContext, block: Block): Promise<boolean> {
  if (ctx.signal?.aborted) return false
  let cancelling: Promise<void> | undefined
  const cancel = () => {
    cancelling ??= cancelCollect(ctx)
  }
  ctx.signal?.addEventListener('abort', cancel, { once: true })
  try {
    await awaitAbortable(
      () =>
        withTimeout(ctx.bot.collectBlock.collect(block, { ignoreNoPath: true }), SKILL_TIMEOUT_MS, 'collect'),
      ctx.signal,
    )
    ctx.signal?.throwIfAborted()
    return true
  } catch (err) {
    if (!ctx.signal?.aborted) noteBodyIssue(ctx, 'collect', err)
    await (cancelling ?? cancelCollect(ctx))
    return false
  } finally {
    ctx.signal?.removeEventListener('abort', cancel)
  }
}

/** Collects up to `n` logs; `shouldStop` is checked between logs. Returns the number gathered. */
/**
 * Why a log run that stopped short is a failure, or null when it is not: a caller with a stop callback
 * (the prototype loop) stops on purpose, so only callers without one learn that the logs ran out.
 */
export function collectShortfall(collected: number, requested: number, stoppable: boolean): string | null {
  if (stoppable || collected >= requested) return null
  return collected === 0
    ? `found no reachable logs (asked for ${requested})`
    : `collected ${collected} of ${requested} logs; no more reachable logs`
}

export async function collectLogs(
  ctx: BodyContext,
  n: number,
  options: CollectOptions = {},
): Promise<number> {
  const before = countItems(ctx.bot, LOGS)
  const shouldStop = options.shouldStop ?? (() => false)
  let failures = 0
  let collected = 0
  // A log the pathfinder could not reach stays unreachable; without this the same nearest log was
  // tried again and again until the failure limit, and the skill gave up beside a forest.
  const unreachable = new Set<string>()
  while (collected < n && failures < MAX_COLLECT_FAILURES) {
    if (ctx.signal?.aborted || shouldStop()) break
    const block = findReachableLog(ctx, options, unreachable)
    if (!block) break
    if (!(await collectOne(ctx, block))) {
      failures += 1
      unreachable.add(positionKey(block.position))
    }
    const updated = countItems(ctx.bot, LOGS) - before
    if (updated > collected) ctx.reportProgress?.({ collected: updated, requested: n })
    collected = updated
  }
  return countItems(ctx.bot, LOGS) - before
}
