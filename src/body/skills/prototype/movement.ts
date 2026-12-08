import pathfinderPkg from 'mineflayer-pathfinder'
import type { Bot } from 'mineflayer'
import { withTimeout, type Position } from '../../../runtime/index.js'
import { lookAtSafely, noteBodyIssue, SKILL_TIMEOUT_MS, type BodyContext } from '../../context.js'
import { awaitAbortable } from './abortable.js'

const { goals } = pathfinderPkg

const EYE_HEIGHT = 1.6
const MAX_END_PATH_DROP = 2
const END_TRAVEL_PITCH = -Math.PI / 2
export const APPROACH_TIMEOUT_MS = 40000
const APPROACH_POLL_MS = 250
const FOLLOW_ENTITY_DISTANCE = 1.5
export const FOLLOW_SAFETY_MARGIN_MS = 3000

type Entity = Bot['entity']
type Goal = NonNullable<Parameters<Bot['pathfinder']['setGoal']>[0]>

/** Stops a goal on abort or explicit cleanup only while it owns pathfinding. */
export function guardGoal(ctx: BodyContext, goal: Goal) {
  // The installed pathfinder exposes a goal getter that its type declaration omits.
  const pathfinder = ctx.bot.pathfinder as Bot['pathfinder'] & { readonly goal: Goal | null }
  const ownsGoal = () => pathfinder.goal === goal
  const stop = () => {
    // stop() latches when idle and silently cancels the next walk.
    if (ownsGoal()) pathfinder.setGoal(null)
  }
  ctx.signal?.addEventListener('abort', stop, { once: true })
  const release = () => ctx.signal?.removeEventListener('abort', stop)
  return { ownsGoal, release, stop }
}

export function findPlayerEntity(ctx: BodyContext, name: string): Entity | null {
  return ctx.bot.players[name]?.entity ?? null
}

function createEndMovements(bot: Bot) {
  const moves = new pathfinderPkg.Movements(bot)
  moves.canDig = false
  moves.allowParkour = false
  moves.allowSprinting = false
  moves.allow1by1towers = false
  moves.scafoldingBlocks = []
  moves.maxDropDown = MAX_END_PATH_DROP
  moves.infiniteLiquidDropdownDistance = false
  return moves
}

export async function goNear(
  ctx: BodyContext,
  pos: Position,
  range = 2,
  ms = SKILL_TIMEOUT_MS,
): Promise<boolean> {
  const { bot } = ctx
  const finder = bot.pathfinder
  const inEnd = bot.game.dimension === 'the_end'
  if (inEnd && finder.goal !== null) return false
  const previous = finder.movements
  const endMovements = inEnd ? createEndMovements(bot) : undefined
  if (endMovements) finder.setMovements(endMovements)
  const goal = new goals.GoalNear(pos.x, pos.y, pos.z, range)
  const guard = guardGoal(ctx, goal)
  const keepGazeDown = () => {
    if (!guard.ownsGoal()) return
    // The pathfinder updates the yaw earlier on this tick. Keep it and lower only the pitch.
    void bot.look(bot.entity.yaw, END_TRAVEL_PITCH, true).catch((error: unknown) => {
      noteBodyIssue(ctx, 'go_to.end_gaze', error)
    })
  }
  if (endMovements) bot.on('physicsTick', keepGazeDown)
  try {
    await awaitAbortable(
      () => withTimeout(ctx.bot.pathfinder.goto(goal), ms, `${ctx.bot.username} goNear`),
      ctx.signal,
    )
    return !ctx.signal?.aborted
  } catch (err) {
    ctx.onPathError(err instanceof Error ? err.message : String(err))
    guard.stop()
    return false
  } finally {
    guard.release()
    if (endMovements) bot.off('physicsTick', keepGazeDown)
    if (endMovements && finder.movements === endMovements) {
      guard.stop()
      if (finder.goal === null) finder.setMovements(previous)
    }
  }
}

export interface ApproachOptions {
  /** Stop when this close to the player, in blocks. */
  readonly range?: number
  readonly ms?: number
  /** Where to look for a player who is out of sight. */
  readonly near?: Position
}

/** How close to `near` the bot walks when the player is out of sight, in blocks. */
const NEAR_HINT_RANGE = 3

/**
 * Follows a (possibly moving) player until within `range` blocks or timeout. A player the bot cannot see
 * is looked for at `near` (where they were last seen, or said they were): the bot walks there first and
 * follows once they come into view; without a hint, or when they are still out of sight there, it fails.
 */
export async function approachPlayer(
  ctx: BodyContext,
  name: string,
  { range = 3, ms = APPROACH_TIMEOUT_MS, near }: ApproachOptions = {},
): Promise<boolean> {
  if (ctx.signal?.aborted) return false
  const deadline = ctx.clock.now() + ms
  if (!findPlayerEntity(ctx, name) && near) await goNear(ctx, near, NEAR_HINT_RANGE, ms)
  const target = findPlayerEntity(ctx, name)
  if (!target || ctx.signal?.aborted) return false
  const goal = new goals.GoalFollow(target, Math.max(1, range - 1))
  const guard = guardGoal(ctx, goal)
  try {
    ctx.bot.pathfinder.setGoal(goal, true)
    while (guard.ownsGoal() && ctx.clock.now() < deadline) {
      const t = findPlayerEntity(ctx, name)
      if (t && t.position.distanceTo(ctx.bot.entity.position) <= range) {
        await awaitAbortable(() => lookAtSafely(ctx, t.position.offset(0, EYE_HEIGHT, 0)), ctx.signal)
        return !ctx.signal?.aborted
      }
      await awaitAbortable(() => ctx.clock.sleep(APPROACH_POLL_MS), ctx.signal)
    }
    return false
  } catch (err) {
    if (!ctx.signal?.aborted) throw err
    return false
  } finally {
    guard.release()
    guard.stop()
  }
}

/** Walks after an entity for `ms` milliseconds (used by the animal-lover hook). */
export async function followEntity(ctx: BodyContext, entityId: number, ms: number): Promise<void> {
  const entity = ctx.bot.entities[entityId]
  if (!entity || ctx.signal?.aborted) return
  const goal = new goals.GoalFollow(entity, FOLLOW_ENTITY_DISTANCE)
  const guard = guardGoal(ctx, goal)
  try {
    ctx.bot.pathfinder.setGoal(goal, true)
    await awaitAbortable(() => ctx.clock.sleep(ms), ctx.signal)
    if (!guard.ownsGoal()) return
    guard.stop()
    await awaitAbortable(
      () =>
        withTimeout(
          lookAtSafely(ctx, entity.position.offset(0, 0.5, 0)),
          FOLLOW_SAFETY_MARGIN_MS,
          'look at followed entity',
        ),
      ctx.signal,
    )
  } catch (err) {
    if (!ctx.signal?.aborted) {
      ctx.record('body', { agent: ctx.bot.username, where: 'followEntity', message: String(err) })
    }
  } finally {
    guard.release()
    guard.stop()
  }
}

/** Starts walking towards `pos` in the background; replaced by the next movement. */
export function holdNear(ctx: BodyContext, pos: Position, range: number): void {
  ctx.bot.pathfinder.setGoal(new goals.GoalNear(pos.x, pos.y, pos.z, range))
}

/** Starts following a player in the background; false when the player is not in view. */
export function followPlayer(ctx: BodyContext, name: string, distance: number): boolean {
  const entity = findPlayerEntity(ctx, name)
  if (!entity) return false
  ctx.bot.pathfinder.setGoal(new goals.GoalFollow(entity, distance), true)
  return true
}
