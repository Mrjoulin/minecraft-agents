// explore: search outward from the current position for a named feature (a village for now) and
// walk to it. The search is a square spiral; the agent's memory decides what to do with the find.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import { spiralOffsets } from './math.js'
import { travelTo, type TravelOut } from './travel.js'

const DEFAULT_RADIUS = 256
const MIN_STEP_BLOCKS = 64
const FEATURE_RADIUS = 48
const VILLAGE_BLOCKS = /^(bell|composter|hay_block)$/

export interface ExploreArgs {
  readonly target: string
  readonly radius?: number
}

export interface ExploreOut extends TravelOut {
  readonly found: boolean
  readonly target: string
}

function villageNearby(ctx: BodyContext): boolean {
  return (
    ctx.bot.findBlocks({
      matching: (block) => VILLAGE_BLOCKS.test(block.name),
      maxDistance: FEATURE_RADIUS,
      count: 1,
    }).length > 0
  )
}

/** Searches outward for `target`; only villages are recognised today. */
export async function explore(ctx: BodyContext, args: ExploreArgs): Promise<SkillResult<ExploreOut>> {
  const started = ctx.clock.now()
  const radius = args.radius ?? DEFAULT_RADIUS
  if (args.target !== 'village') {
    return failed('TARGET_GONE', `Unknown explore target "${args.target}"`, 0)
  }
  const step = Math.max(MIN_STEP_BLOCKS, Math.floor(radius / 4))
  const here = ctx.bot.entity.position
  const origin = { x: here.x, y: here.y, z: here.z }
  for (const offset of spiralOffsets(radius, step)) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'explore cancelled', ctx.clock.now() - started)
    const point = { x: origin.x + offset.x, y: origin.y, z: origin.z + offset.z }
    const moved = await travelTo(ctx, point)
    if (!moved.ok) continue
    if (!villageNearby(ctx)) continue
    return succeeded({ ...moved.out, found: true, target: args.target }, ctx.clock.now() - started)
  }
  return failed('TARGET_GONE', `No ${args.target} within ${radius} blocks`, ctx.clock.now() - started)
}
