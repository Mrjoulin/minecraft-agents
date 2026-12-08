// Bot-side helpers shared by the portal skills: block lookups, walking with safe movement rules, placing a
// block against a reference and waiting for the world to change. Every wait has a timeout and honours the
// context's AbortSignal.
import pathfinderPkg from 'mineflayer-pathfinder'
import { Vec3 } from 'vec3'
import { errorMessage, withTimeout, type Position } from '../../../runtime/index.js'
import { noteBodyIssue, type BodyContext } from '../../context.js'
import { awaitAbortable } from '../prototype/abortable.js'
import { guardGoal } from '../prototype/movement.js'
import type { BlockProbe } from './site.js'
import type { PlaceStep } from './layout.js'

const { goals } = pathfinderPkg

const EQUIP_TIMEOUT_MS = 5_000
const PLACE_TIMEOUT_MS = 6_000
const WALK_TIMEOUT_MS = 30_000
const POLL_MS = 100
const SETTLE_MS = 150
const DRY_LIQUID_COST = 1_000

/** Blocks that carry a player to another dimension. */
export const PORTAL_BLOCKS: ReadonlySet<string> = new Set(['nether_portal', 'end_portal'])

interface SafeMovements {
  canDig: boolean
  liquidCost: number
  canSwim: boolean
  maxDropDown: number
}

export const toVec = (p: Position): Vec3 => new Vec3(p.x, p.y, p.z)

/** `overworld`, `the_nether` or `the_end`: Mineflayer sometimes keeps the `minecraft:` prefix. */
export function dimensionOf(ctx: BodyContext): string {
  return ctx.bot.game.dimension.replace(/^minecraft:/, '')
}

export function blockName(ctx: BodyContext, p: Position): string | null {
  return ctx.bot.blockAt(toVec(p))?.name ?? null
}

export function probeOf(ctx: BodyContext): BlockProbe {
  return (p) => blockName(ctx, p)
}

/** Polls until `predicate` holds, the timeout passes or the skill is cancelled. */
export async function waitUntil(
  ctx: BodyContext,
  predicate: () => boolean,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = ctx.clock.now() + timeoutMs
  while (!ctx.signal?.aborted) {
    if (predicate()) return true
    if (ctx.clock.now() >= deadline) return false
    await ctx.clock.sleep(POLL_MS)
  }
  return false
}

/** Runs a walk with digging off (it must never tunnel through the frame) and water and lava avoided. */
async function withSafeMovements<T>(ctx: BodyContext, run: () => Promise<T>): Promise<T> {
  // The pathfinder's runtime object has these fields; its type declarations omit them.
  const moves = ctx.bot.pathfinder.movements as unknown as SafeMovements
  const previous = { ...moves }
  moves.canDig = false
  moves.liquidCost = DRY_LIQUID_COST
  moves.canSwim = false
  moves.maxDropDown = 1
  try {
    return await run()
  } finally {
    moves.canDig = previous.canDig
    moves.liquidCost = previous.liquidCost
    moves.canSwim = previous.canSwim
    moves.maxDropDown = previous.maxDropDown
  }
}

type Goal = NonNullable<Parameters<BodyContext['bot']['pathfinder']['setGoal']>[0]>

/** Walks to a goal and clears it afterwards; false on a failed path, a timeout or a cancel. */
export async function walkToGoal(
  ctx: BodyContext,
  goal: Goal,
  label: string,
  timeoutMs = WALK_TIMEOUT_MS,
): Promise<boolean> {
  const guard = guardGoal(ctx, goal)
  try {
    await withSafeMovements(ctx, () =>
      awaitAbortable(() => withTimeout(ctx.bot.pathfinder.goto(goal), timeoutMs, label), ctx.signal),
    )
    return !ctx.signal?.aborted
  } catch (err) {
    if (!ctx.signal?.aborted) ctx.onPathError(errorMessage(err))
    return false
  } finally {
    guard.release()
    guard.stop()
  }
}

/** Walks onto a block position (the feet end up in that cell). */
export function walkToCell(ctx: BodyContext, cell: Position, label: string): Promise<boolean> {
  return walkToGoal(ctx, new goals.GoalBlock(cell.x, cell.y, cell.z), label)
}

export { goals }

/** Puts the named item in the hand; false when it is not carried or cannot be equipped. */
export async function equipNamed(ctx: BodyContext, name: string): Promise<boolean> {
  const item = ctx.bot.inventory.items().find((candidate) => candidate.name === name)
  if (!item) return false
  if (ctx.bot.heldItem?.name === name) return true
  try {
    await awaitAbortable(
      () => withTimeout(ctx.bot.equip(item, 'hand'), EQUIP_TIMEOUT_MS, `equip ${name}`),
      ctx.signal,
    )
    return true
  } catch (err) {
    if (!ctx.signal?.aborted) noteBodyIssue(ctx, 'portal.equip', err)
    return false
  }
}

/** Places `item` at the step's target against its reference block, and checks the block really arrived. */
export async function placeStep(ctx: BodyContext, step: PlaceStep, item: string): Promise<boolean> {
  const placed = () => blockName(ctx, step.target) === item
  if (placed()) return true
  const reference = ctx.bot.blockAt(toVec(step.reference))
  if (!reference || !(await equipNamed(ctx, item))) return false
  try {
    await awaitAbortable(
      () => withTimeout(ctx.bot.placeBlock(reference, toVec(step.face)), PLACE_TIMEOUT_MS, 'place block'),
      ctx.signal,
    )
  } catch (err) {
    if (ctx.signal?.aborted) return false
    // The server may have placed it although the update came late; the check below decides.
    noteBodyIssue(ctx, 'portal.place', err)
  }
  await ctx.clock.sleep(SETTLE_MS)
  return placed()
}

/** Nearest block of a portal kind within `radius`, preferring blocks with solid footing underneath. */
export function nearestPortalBlock(ctx: BodyContext, radius: number): Position | null {
  const here = ctx.bot.entity.position
  const found = ctx.bot.findBlocks({
    matching: (block) => PORTAL_BLOCKS.has(block.name),
    maxDistance: radius,
    count: 64,
  })
  const standable = found.filter(
    (p) => !PORTAL_BLOCKS.has(blockName(ctx, { x: p.x, y: p.y - 1, z: p.z }) ?? ''),
  )
  const pool = standable.length > 0 ? standable : found
  const nearest = [...pool].sort((a, b) => a.distanceTo(here) - b.distanceTo(here))[0]
  return nearest ? { x: nearest.x, y: nearest.y, z: nearest.z } : null
}
