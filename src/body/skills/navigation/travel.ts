// Long travel: split a route into short legs, detect stalled pathfinding and retry with a jittered
// waypoint. Used by explore and return_to; the same core will serve S9 and S11.
import pathfinderPkg from 'mineflayer-pathfinder'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { errorMessage, withTimeout, type Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { awaitAbortable } from '../prototype/abortable.js'
import { guardGoal } from '../prototype/movement.js'
import { travelLegs } from './math.js'
import { createStuckDetector } from './stuck.js'

const { goals } = pathfinderPkg

const LEG_LENGTH_BLOCKS = 16
const LEG_TIMEOUT_MS = 120_000
const STUCK_TIMEOUT_MS = 12_000
const STUCK_POLL_MS = 500
const JITTERS = Object.freeze([
  [0, 12],
  [0, -12],
  [12, 0],
] as const)

interface SurfaceMovements {
  canDig: boolean
  maxDropDown: number
}

/** Keeps long travel on the surface: no digging, no dropping into caves. */
async function withSurfaceMovements<T>(ctx: BodyContext, run: () => Promise<T>): Promise<T> {
  // The pathfinder's runtime object has these fields; its type declarations omit them.
  const movements = ctx.bot.pathfinder.movements as unknown as SurfaceMovements
  const previous = { canDig: movements.canDig, maxDropDown: movements.maxDropDown }
  movements.canDig = false
  movements.maxDropDown = 1
  try {
    return await run()
  } finally {
    movements.canDig = previous.canDig
    movements.maxDropDown = previous.maxDropDown
  }
}

export interface TravelOptions {
  readonly dimension?: string
}

export interface TravelOut {
  readonly reached: boolean
  readonly position: Position
  readonly legs: number
}

type LegResult = 'ok' | 'stuck' | 'failed'

async function walkLeg(ctx: BodyContext, target: Position): Promise<LegResult> {
  const goal = new goals.GoalXZ(Math.floor(target.x), Math.floor(target.z))
  const guard = guardGoal(ctx, goal)
  const detector = createStuckDetector({ minMoveBlocks: 0.75, timeoutMs: STUCK_TIMEOUT_MS })
  let stopMonitor = () => undefined
  const monitor = new Promise<'stuck'>((resolve) => {
    const timer = setInterval(() => {
      if (!detector.update(ctx.bot.entity.position, ctx.clock.now())) return
      clearInterval(timer)
      resolve('stuck')
    }, STUCK_POLL_MS)
    stopMonitor = () => {
      clearInterval(timer)
    }
  })
  try {
    const walk = withTimeout(ctx.bot.pathfinder.goto(goal), LEG_TIMEOUT_MS, 'travel leg').then(
      () => 'ok' as const,
      (err: unknown) => {
        ctx.onPathError(errorMessage(err))
        return 'failed' as const
      },
    )
    const result = await awaitAbortable(() => Promise.race([walk, monitor]), ctx.signal)
    if (result !== 'ok') guard.stop()
    return result
  } finally {
    stopMonitor()
    guard.release()
    guard.stop()
  }
}

async function recoverStuck(ctx: BodyContext, leg: Position): Promise<boolean> {
  for (const [dx, dz] of JITTERS) {
    if ((await walkLeg(ctx, { x: leg.x + dx, y: leg.y, z: leg.z + dz })) === 'ok') return true
  }
  return false
}

/** Walks to the target in short legs; jitters each stalled leg before giving up. */
export async function travelTo(
  ctx: BodyContext,
  target: Position,
  options: TravelOptions = {},
): Promise<SkillResult<TravelOut>> {
  return withSurfaceMovements(ctx, () => travelToInner(ctx, target, options))
}

async function travelToInner(
  ctx: BodyContext,
  target: Position,
  options: TravelOptions,
): Promise<SkillResult<TravelOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  if (ctx.signal?.aborted) return failed('CANCELLED', 'Travel cancelled', 0)
  if (options.dimension && !ctx.bot.game.dimension.endsWith(options.dimension)) {
    return failed(
      'NO_PATH',
      `Travel target is in ${options.dimension}, bot is in ${ctx.bot.game.dimension}`,
      0,
    )
  }
  const here = ctx.bot.entity.position
  const legs = travelLegs({ x: here.x, y: here.y, z: here.z }, target, LEG_LENGTH_BLOCKS)
  let completed = 0
  for (const leg of legs) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'Travel cancelled', took())
    const direct = await walkLeg(ctx, leg)
    if (direct === 'failed') {
      if (!(await recoverStuck(ctx, leg)))
        return failed('NO_PATH', `Path failed near ${leg.x} ${leg.z}`, took())
    }
    if (direct === 'stuck') {
      if (!(await recoverStuck(ctx, leg))) return failed('NO_PATH', `Stuck near ${leg.x} ${leg.z}`, took())
    }
    completed += 1
    ctx.reportProgress?.({ leg: completed, of: legs.length })
  }
  const end = ctx.bot.entity.position
  return succeeded({ reached: true, position: { x: end.x, y: end.y, z: end.z }, legs: completed }, took())
}
