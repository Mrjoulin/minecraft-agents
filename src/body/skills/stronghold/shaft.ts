// Dig straight down until stronghold stone shows up, stopping before lava, water or an endless fall.
import { Vec3 } from 'vec3'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import type { Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { digAt } from '../mining/index.js'
import { shaftHazard } from './shaft-safety.js'
import { waitFor } from './wait.js'

const FALL_WAIT_MS = 2_500
const MAX_DIG_FAILURES = 3

export interface ShaftOut {
  readonly startY: number
  readonly endY: number
}

/** Digs one block under the bot and waits for it to drop into the gap; false when it did not. */
async function digStep(ctx: BodyContext, feet: Position, signal: AbortSignal): Promise<boolean> {
  const dug = await digAt(ctx, { x: feet.x, y: feet.y - 1, z: feet.z })
  if (!dug) return false
  return waitFor(ctx, FALL_WAIT_MS, () => Math.floor(ctx.bot.entity.position.y) < feet.y, signal)
}

/** Digs down from where the bot stands until `found()` holds or `minY` is reached. */
export async function digShaft(
  ctx: BodyContext & { readonly signal: AbortSignal },
  minY: number,
  found: () => boolean,
): Promise<SkillResult<ShaftOut>> {
  const started = ctx.clock.now()
  const startY = Math.floor(ctx.bot.entity.position.y)
  const blockAt = (p: Position) => ctx.bot.blockAt(new Vec3(p.x, p.y, p.z))
  let failures = 0
  for (;;) {
    ctx.signal.throwIfAborted()
    const here = ctx.bot.entity.position.floored()
    const feet = { x: here.x, y: here.y, z: here.z }
    const endY = feet.y
    if (found()) return succeeded({ startY, endY }, ctx.clock.now() - started)
    if (feet.y <= minY)
      return failed('TARGET_GONE', `No stronghold found down to y ${minY}`, ctx.clock.now() - started)
    const hazard = shaftHazard(feet, blockAt)
    if (hazard)
      return failed('DANGER', `Stopped digging down at y ${feet.y}: ${hazard}`, ctx.clock.now() - started)
    if (await digStep(ctx, feet, ctx.signal)) continue
    failures += 1
    if (failures >= MAX_DIG_FAILURES)
      return failed('NO_PATH', `Could not dig down from y ${feet.y}`, ctx.clock.now() - started)
  }
}
