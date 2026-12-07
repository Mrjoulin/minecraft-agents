// pillar_up: jump and place a block under the feet, one block per jump. Needed for End pillars
// and for climbing out of one-block holes.
import { Vec3 } from 'vec3'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { blockAtPosition, equipPlaceable, isAirBlock, pillarReference, pillarTarget } from './placement.js'

const JUMP_TIMEOUT_MS = 2_000
const LAND_TIMEOUT_MS = 2_000
const POLL_MS = 50

export interface PillarUpOut {
  readonly startY: number
  readonly endY: number
  readonly placed: number
}

async function waitFor(ctx: BodyContext, predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = ctx.clock.now() + timeoutMs
  while (ctx.clock.now() < deadline) {
    if (predicate()) return true
    if (ctx.signal?.aborted) return false
    await ctx.clock.sleep(POLL_MS)
  }
  return false
}

/** Raises the bot by placing carried blocks under itself, one per jump. */
export async function pillarUp(ctx: BodyContext, blocks: number): Promise<SkillResult<PillarUpOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  const startY = Math.floor(ctx.bot.entity.position.y)
  let placed = 0
  for (let index = 0; index < blocks; index++) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'pillar_up cancelled', took())
    if (!(await equipPlaceable(ctx))) return failed('NO_MATERIAL', 'Need a building block', took())
    const takeoff = ctx.bot.entity.position.y
    try {
      ctx.bot.setControlState('jump', true)
      if (!(await waitFor(ctx, () => ctx.bot.entity.position.y >= takeoff + 1, JUMP_TIMEOUT_MS))) {
        return failed('TIMEOUT', 'The bot could not jump high enough to place a block', took())
      }
      const target = pillarTarget(ctx.bot.entity.position)
      const reference = blockAtPosition(ctx, pillarReference(target))
      if (!reference || isAirBlock(reference.name)) {
        return failed('DANGER', `No block under the pillar at ${target.x} ${target.y} ${target.z}`, took())
      }
      const occupied = blockAtPosition(ctx, target)
      if (occupied && !isAirBlock(occupied.name)) {
        return failed('DANGER', `Pillar target ${target.x} ${target.y} ${target.z} is occupied`, took())
      }
      await ctx.bot.lookAt(new Vec3(target.x + 0.5, target.y + 0.5, target.z + 0.5), true)
      await ctx.bot.placeBlock(reference, new Vec3(0, 1, 0))
      if (!(await waitFor(ctx, () => ctx.bot.entity.position.y >= takeoff + 1, LAND_TIMEOUT_MS))) {
        return failed('TIMEOUT', 'The bot did not land on the new pillar block', took())
      }
      placed += 1
    } catch (err) {
      return failed('INTERNAL', `pillar_up failed: ${errorMessage(err)}`, took())
    } finally {
      ctx.bot.setControlState('jump', false)
    }
  }
  return succeeded({ startY, endY: Math.floor(ctx.bot.entity.position.y), placed }, took())
}
