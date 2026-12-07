import pathfinderPkg from 'mineflayer-pathfinder'
import type { Bot } from 'mineflayer'
import { withTimeout, type Position } from '../../../runtime/index.js'
import { lookAtSafely, SKILL_TIMEOUT_MS, type BodyContext } from '../../context.js'
import { awaitAbortable } from './abortable.js'

const { goals } = pathfinderPkg

const EYE_HEIGHT = 1.6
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

export async function goNear(
  ctx: BodyContext,
  pos: Position,
  range = 2,
  ms = SKILL_TIMEOUT_MS,
): Promise<boolean> {
  const goal = new goals.GoalNear(pos.x, pos.y, pos.z, range)
  const guard = guardGoal(ctx, goal)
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
  }
}

/** Follows a (possibly moving) player until within `range` blocks or timeout. */
export async function approachPlayer(
  ctx: BodyContext,
  name: string,
  range = 3,
  ms = APPROACH_TIMEOUT_MS,
): Promise<boolean> {
  const target = findPlayerEntity(ctx, name)
  if (!target || ctx.signal?.aborted) return false
  const deadline = ctx.clock.now() + ms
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
