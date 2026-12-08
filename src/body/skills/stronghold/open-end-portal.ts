// open_end_portal: from a triangulated stronghold position (or from inside the stronghold) to a lit portal.
// Phases: walk to the staircase, dig down to stronghold stone, find the portal room, fill the frames.
import { z } from 'zod'
import {
  failed,
  succeeded,
  type Missing,
  type SkillResult,
  type SkillSpec,
} from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import { approachStaircase } from './approach.js'
import { watchDamage } from './damage-watch.js'
import { countEyes } from './eyes.js'
import type { EyeLog } from './eye-log.js'
import { fillFrames, type FillOut } from './fill-frames.js'
import { findPortalRoom } from './find-room.js'
import { digShaft } from './shaft.js'
import { eatWhenHungry } from './upkeep.js'
import { isNearStronghold } from './world-scan.js'

const CONTACT_BLOCKS = 4
const INSIDE_BLOCKS = 6
const MIN_DIG_Y = -48
const SECONDS_PER_BLOCK = 0.8
const DIG_AND_SEARCH_SECONDS = 900

type PortalContext = BodyContext & { readonly signal: AbortSignal }

export interface OpenPortalOut extends FillOut {
  readonly eyesLeft: number
}

function isInside(ctx: BodyContext): boolean {
  return isNearStronghold(ctx.bot, INSIDE_BLOCKS)
}

function needs(ctx: BodyContext, log: EyeLog): readonly Missing[] {
  const missing: Missing[] = []
  if (countEyes(ctx.bot) === 0) missing.push({ need: 'ender_eye', count: 1 })
  if (!log.estimate() && !isInside(ctx)) missing.push({ need: 'stronghold_position' })
  return missing
}

function estimateSeconds(ctx: BodyContext, log: EyeLog): { readonly seconds: number } {
  const point = log.estimate()?.point
  if (!point || isInside(ctx)) return { seconds: DIG_AND_SEARCH_SECONDS }
  const { x, z } = ctx.bot.entity.position
  const walking = Math.hypot(point.x - x, point.z - z) * SECONDS_PER_BLOCK
  return { seconds: walking + DIG_AND_SEARCH_SECONDS }
}

async function reachStronghold(ctx: PortalContext, log: EyeLog): Promise<SkillResult<unknown>> {
  const estimate = log.estimate()
  if (!estimate) return failed('TARGET_GONE', 'The stronghold position is not known; triangulate first', 0)
  ctx.reportProgress?.({ phase: 'approach', x: estimate.point.x, z: estimate.point.z })
  const arrived = await approachStaircase(ctx, estimate.point)
  if (!arrived.ok) return arrived
  ctx.reportProgress?.({ phase: 'dig_down' })
  await eatWhenHungry(ctx, ctx.signal, 'dig_down')
  return digShaft(ctx, MIN_DIG_Y, () => isNearStronghold(ctx.bot, CONTACT_BLOCKS))
}

async function openPortal(ctx: PortalContext, log: EyeLog): Promise<SkillResult<OpenPortalOut>> {
  if (!isInside(ctx)) {
    const reached = await reachStronghold(ctx, log)
    if (!reached.ok) return reached
  }
  ctx.reportProgress?.({ phase: 'find_room' })
  await eatWhenHungry(ctx, ctx.signal, 'find_room')
  const room = await findPortalRoom(ctx)
  if (!room.ok) return room
  ctx.reportProgress?.({ phase: 'fill_frames', frames: room.out.frames })
  await eatWhenHungry(ctx, ctx.signal, 'fill_frames')
  const filled = await fillFrames(ctx)
  if (!filled.ok) return filled
  return succeeded({ ...filled.out, eyesLeft: countEyes(ctx.bot) }, filled.took)
}

/** The `open_end_portal` skill; it reads the position `triangulate` stored in the log. */
export function createOpenEndPortalSkill(
  log: EyeLog,
): SkillSpec<BodyContext, Record<string, never>, OpenPortalOut> {
  return {
    name: 'open_end_portal',
    description: 'Find the portal room in the stronghold and put eyes of ender into the empty frames',
    args: z.strictObject({}),
    preconditions: (ctx) => needs(ctx, log),
    estimate: (ctx) => estimateSeconds(ctx, log),
    async run(ctx, _args, signal) {
      const started = ctx.clock.now()
      const stopWatching = watchDamage(ctx, 'stronghold.damage')
      try {
        const result = await openPortal({ ...ctx, signal }, log)
        return result.ok ? result : { ...result, took: ctx.clock.now() - started }
      } catch (err) {
        if (signal.aborted) return failed('CANCELLED', 'Cancelled by caller', ctx.clock.now() - started)
        return failed('INTERNAL', err instanceof Error ? err.message : String(err), ctx.clock.now() - started)
      } finally {
        stopWatching()
      }
    },
  }
}
