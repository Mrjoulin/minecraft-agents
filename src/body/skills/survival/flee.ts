import pathfinderPkg from 'mineflayer-pathfinder'
import { type Vec3 } from 'vec3'
import { z } from 'zod'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage, withTimeout, type Position } from '../../../runtime/index.js'
import { toPosition, toVec3, type Block, type BodyContext } from '../../context.js'

const PositionSchema = z.object({ x: z.number(), y: z.number(), z: z.number() })
const ArgsSchema = z.object({ from: PositionSchema.optional() })
const SEARCH_RADII = [4, 6, 8] as const
const SEARCH_HEIGHTS = [0, 1, -1] as const
const DIRECTIONS = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
] as const
const DANGER_BLOCKS = new Set([
  'lava',
  'water',
  'fire',
  'soul_fire',
  'magma_block',
  'cactus',
  'campfire',
  'soul_campfire',
  'powder_snow',
])
const MAX_ATTEMPTS = 3
const ATTEMPT_MS = 2_500
const MS_PER_SECOND = 1_000
const THREAT_GAIN_BLOCKS = 2

type Args = z.infer<typeof ArgsSchema>
type Bot = BodyContext['bot']
type Goal = NonNullable<Parameters<Bot['pathfinder']['setGoal']>[0]>
type Outcome = 'reached' | 'blocked' | 'interrupted'

function usable(block: Block | null, box: 'empty' | 'block'): boolean {
  return block?.boundingBox === box && !DANGER_BLOCKS.has(block.name)
}

/** Checks clear loaded feet and headspace above safe support. */
export function safeFooting(bot: Bot, foot: Vec3): boolean {
  return (
    usable(bot.blockAt(foot), 'empty') &&
    usable(bot.blockAt(foot.offset(0, 1, 0)), 'empty') &&
    usable(bot.blockAt(foot.offset(0, -1, 0)), 'block')
  )
}

function increasesSeparation(start: Vec3, end: Vec3, from: Vec3 | undefined): boolean {
  return !from || end.distanceTo(from) >= start.distanceTo(from) + THREAT_GAIN_BLOCKS
}

export function candidates(bot: Bot, start: Vec3, from: Vec3 | undefined): Vec3[] {
  const origin = start.floored()
  const points = SEARCH_RADII.flatMap((radius) =>
    DIRECTIONS.flatMap(([dx, dz]) => SEARCH_HEIGHTS.map((dy) => origin.offset(radius * dx, dy, radius * dz))),
  )
  return points
    .filter((foot) => increasesSeparation(start, foot.offset(0.5, 0, 0.5), from) && safeFooting(bot, foot))
    .sort((a, b) => a.distanceSquared(start) - b.distanceSquared(start))
}

/** Makes one bounded walk and clears only the goal this walk owns. */
export async function walkTo(ctx: BodyContext, foot: Vec3, signal: AbortSignal): Promise<Outcome> {
  const goal = new pathfinderPkg.goals.GoalBlock(foot.x, foot.y, foot.z)
  // The installed pathfinder exposes its active goal, but its type declaration omits it.
  const path = ctx.bot.pathfinder as Bot['pathfinder'] & { readonly goal: Goal | null }
  const clearOwned = () => {
    if (path.goal === goal) path.setGoal(null)
  }
  let interrupt: () => void = () => undefined
  const stopped = new Promise<never>((_, reject) => {
    interrupt = () => {
      clearOwned()
      reject(new Error('Refuge walk cancelled'))
    }
    signal.addEventListener('abort', interrupt, { once: true })
  })
  try {
    signal.throwIfAborted()
    await Promise.race([withTimeout(path.goto(goal), ATTEMPT_MS, 'reach refuge'), stopped])
    return 'reached'
  } catch (error) {
    if (signal.aborted || path.goal !== goal) return 'interrupted'
    ctx.onPathError(errorMessage(error))
    return 'blocked'
  } finally {
    signal.removeEventListener('abort', interrupt)
    clearOwned()
  }
}

async function flee(ctx: BodyContext, { from }: Args, signal: AbortSignal) {
  const began = ctx.clock.now()
  const took = () => ctx.clock.now() - began
  const cancelled = () => signal.aborted
  if (cancelled()) return failed('CANCELLED', 'Refuge walk cancelled', took())
  const start = ctx.bot.entity.position.clone()
  const threat = from && toVec3(from)
  for (const foot of candidates(ctx.bot, start, threat).slice(0, MAX_ATTEMPTS)) {
    if (!safeFooting(ctx.bot, foot)) continue
    const outcome = await walkTo(ctx, foot, signal)
    if (outcome === 'interrupted' || cancelled()) return failed('CANCELLED', 'Refuge walk cancelled', took())
    const here = ctx.bot.entity.position
    if (
      outcome === 'reached' &&
      here.floored().equals(foot) &&
      safeFooting(ctx.bot, foot) &&
      increasesSeparation(start, here, threat)
    ) {
      return succeeded({ position: toPosition(here) }, took())
    }
  }
  return failed('NO_PATH', 'Could not reach known safe footing nearby', took())
}

/** Moves to nearby safe footing, increasing separation from a supplied threat. */
export const fleeSkill: SkillSpec<BodyContext, Args, { readonly position: Position }> = {
  name: 'flee',
  description: 'Move to nearby safe footing away from a threat',
  args: ArgsSchema,
  preconditions: () => [],
  estimate: () => ({ seconds: (MAX_ATTEMPTS * ATTEMPT_MS) / MS_PER_SECOND }),
  run: flee,
}
