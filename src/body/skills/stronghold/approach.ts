// Walk to the stronghold's entrance staircase, in the legs S5 long travel provides.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import type { Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { travelTo } from '../navigation/index.js'
import type { Point2 } from './eye-math.js'

/** The staircase's centre sits 4 blocks in from the chunk corner that eyes point at. */
const STAIRCASE_OFFSET_BLOCKS = 4
const ATTEMPTS = 3
const ARRIVED_BLOCKS = 6

function staircaseTarget(corner: Point2, y: number): Position {
  return { x: corner.x + STAIRCASE_OFFSET_BLOCKS, y, z: corner.z + STAIRCASE_OFFSET_BLOCKS }
}

function isArrived(ctx: BodyContext, target: Position): boolean {
  const { x, z } = ctx.bot.entity.position
  return Math.hypot(x - target.x, z - target.z) <= ARRIVED_BLOCKS
}

/** Travels to above the staircase; each retry plans again from wherever the last attempt stopped. */
export async function approachStaircase(
  ctx: BodyContext & { readonly signal: AbortSignal },
  corner: Point2,
): Promise<SkillResult<{ readonly legs: number }>> {
  const started = ctx.clock.now()
  const target = staircaseTarget(corner, ctx.bot.entity.position.y)
  let legs = 0
  let lastDetail = 'no attempt made'
  for (let attempt = 0; attempt < ATTEMPTS && !isArrived(ctx, target); attempt += 1) {
    ctx.signal.throwIfAborted()
    const moved = await travelTo(ctx, target)
    const at = ctx.bot.entity.position
    ctx.record('body', {
      where: 'stronghold.approach',
      attempt,
      ok: moved.ok,
      legs: moved.ok ? moved.out.legs : -1,
      at: [at.x, at.y, at.z],
      ground: ctx.bot.entity.onGround,
      feet: ctx.bot.blockAt(at)?.name,
      below: ctx.bot.blockAt(at.offset(0, -1, 0))?.name,
      above: ctx.bot.blockAt(at.offset(0, 2, 0))?.name,
      error: ctx.bot.pathfinder.goal === null ? 'no goal' : 'goal',
      target: [target.x, target.z],
    })
    if (moved.ok) legs += moved.out.legs
    else lastDetail = moved.detail
  }
  if (!isArrived(ctx, target))
    return failed('NO_PATH', `Could not reach the stairs: ${lastDetail}`, ctx.clock.now() - started)
  return succeeded({ legs }, ctx.clock.now() - started)
}
