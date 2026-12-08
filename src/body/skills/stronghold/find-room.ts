// Find the portal room once the bot is inside the stronghold: look for frames, and if none are in range walk
// to the part of the stronghold least visited so far.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import { pickFrontier } from './stronghold-blocks.js'
import { walkInStronghold } from './walking.js'
import { FRAME_SCAN_BLOCKS, findFrames, strongholdCells } from './world-scan.js'

const CELL_SCAN_BLOCKS = 48
const MAX_HOPS = 10
const HOP_RANGE_BLOCKS = 3
const HOP_LABEL = 'walk through the stronghold'

type RoomContext = BodyContext & { readonly signal: AbortSignal }

export interface RoomOut {
  readonly frames: number
  readonly hops: number
}

/** Looks for portal frames, hopping to unvisited stronghold stone between looks. */
export async function findPortalRoom(ctx: RoomContext): Promise<SkillResult<RoomOut>> {
  const started = ctx.clock.now()
  const visited = [toPosition(ctx.bot.entity.position)]
  for (let hops = 0; hops <= MAX_HOPS; hops += 1) {
    ctx.signal.throwIfAborted()
    const frames = findFrames(ctx.bot, FRAME_SCAN_BLOCKS)
    if (frames.length > 0) return succeeded({ frames: frames.length, hops }, ctx.clock.now() - started)
    const here = toPosition(ctx.bot.entity.position)
    const target = pickFrontier(strongholdCells(ctx.bot, CELL_SCAN_BLOCKS), visited, here)
    if (!target) break
    visited.push(target)
    await walkInStronghold(ctx, target, HOP_RANGE_BLOCKS, HOP_LABEL)
  }
  return failed(
    'TARGET_GONE',
    'No portal room found in the part of the stronghold reached',
    ctx.clock.now() - started,
  )
}
