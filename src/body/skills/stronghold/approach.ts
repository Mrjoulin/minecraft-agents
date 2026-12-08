// Walk to the stronghold's entrance staircase, in stages of S5 long travel with a meal between stages.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import type { Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { travelTo } from '../navigation/index.js'
import type { Point2 } from './eye-math.js'
import { eatWhenHungry } from './upkeep.js'

/** The staircase's centre sits 4 blocks in from the chunk corner that eyes point at. */
const STAIRCASE_OFFSET_BLOCKS = 4
const STAGE_BLOCKS = 250
const ARRIVED_BLOCKS = 6
const FAILED_STAGES_ALLOWED = 3

function staircaseTarget(corner: Point2, y: number): Position {
  return { x: corner.x + STAIRCASE_OFFSET_BLOCKS, y, z: corner.z + STAIRCASE_OFFSET_BLOCKS }
}

function gapTo(ctx: BodyContext, target: Position): number {
  const { x, z } = ctx.bot.entity.position
  return Math.hypot(x - target.x, z - target.z)
}

/** The point at most `STAGE_BLOCKS` from the bot on the straight line to `target`. */
function nextStage(ctx: BodyContext, target: Position): Position {
  const { x, y, z } = ctx.bot.entity.position
  const gap = gapTo(ctx, target)
  if (gap <= STAGE_BLOCKS) return target
  const share = STAGE_BLOCKS / gap
  return { x: x + (target.x - x) * share, y, z: z + (target.z - z) * share }
}

/** Travels to above the staircase; a stage that fails is planned again from wherever it stopped. */
export async function approachStaircase(
  ctx: BodyContext & { readonly signal: AbortSignal },
  corner: Point2,
): Promise<SkillResult<{ readonly legs: number }>> {
  const started = ctx.clock.now()
  const target = staircaseTarget(corner, ctx.bot.entity.position.y)
  let legs = 0
  let failures = 0
  let lastDetail = 'no stage walked'
  while (gapTo(ctx, target) > ARRIVED_BLOCKS && failures < FAILED_STAGES_ALLOWED) {
    ctx.signal.throwIfAborted()
    const moved = await travelTo(ctx, nextStage(ctx, target))
    if (moved.ok) legs += moved.out.legs
    else {
      failures += 1
      lastDetail = moved.detail
    }
    await eatWhenHungry(ctx, ctx.signal, 'approach')
  }
  if (gapTo(ctx, target) > ARRIVED_BLOCKS)
    return failed('NO_PATH', `Could not reach the stairs: ${lastDetail}`, ctx.clock.now() - started)
  return succeeded({ legs }, ctx.clock.now() - started)
}
