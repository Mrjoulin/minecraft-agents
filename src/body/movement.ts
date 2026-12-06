import pathfinderPkg from 'mineflayer-pathfinder'
import type { Bot } from 'mineflayer'
import { withTimeout, type Position } from '../runtime/index.js'
import { lookAtSafely, SKILL_TIMEOUT_MS, type BodyContext } from './context.js'

const { goals } = pathfinderPkg

const EYE_HEIGHT = 1.6
const APPROACH_TIMEOUT_MS = 40000
const APPROACH_POLL_MS = 250
const FOLLOW_ENTITY_DISTANCE = 1.5
const FOLLOW_SAFETY_MARGIN_MS = 3000

type Entity = Bot['entity']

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
  try {
    await withTimeout(ctx.bot.pathfinder.goto(goal), ms, `${ctx.bot.username} goNear`)
    return true
  } catch (err) {
    ctx.onPathError(err instanceof Error ? err.message : String(err))
    // setGoal(null), not stop(): stop() latches when idle and silently cancels the *next* walk.
    ctx.bot.pathfinder.setGoal(null)
    return false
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
  if (!target) return false
  const deadline = ctx.clock.now() + ms
  ctx.bot.pathfinder.setGoal(new goals.GoalFollow(target, Math.max(1, range - 1)), true)
  try {
    while (ctx.clock.now() < deadline) {
      const t = findPlayerEntity(ctx, name)
      if (t && t.position.distanceTo(ctx.bot.entity.position) <= range) {
        await lookAtSafely(ctx, t.position.offset(0, EYE_HEIGHT, 0))
        return true
      }
      await ctx.clock.sleep(APPROACH_POLL_MS)
    }
    return false
  } finally {
    ctx.bot.pathfinder.setGoal(null)
  }
}

/** Walks after an entity for `ms` milliseconds (used by the animal-lover hook). */
export async function followEntity(ctx: BodyContext, entityId: number, ms: number): Promise<void> {
  const entity = ctx.bot.entities[entityId]
  if (!entity) return
  ctx.bot.pathfinder.setGoal(new goals.GoalFollow(entity, FOLLOW_ENTITY_DISTANCE), true)
  await ctx.clock.sleep(ms)
  ctx.bot.pathfinder.setGoal(null)
  await withTimeout(
    lookAtSafely(ctx, entity.position.offset(0, 0.5, 0)),
    FOLLOW_SAFETY_MARGIN_MS,
    'look at followed entity',
  ).catch((err: unknown) => {
    ctx.record('body', { agent: ctx.bot.username, where: 'followEntity', message: String(err) })
  })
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
