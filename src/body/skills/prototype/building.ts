// Placing blocks. Deterministic: the LLM only decides *what* to build.
import pathfinderPkg from 'mineflayer-pathfinder'
import { Vec3 } from 'vec3'
import type { BuildOptions, BuildResult } from '../../../contracts/index.js'
import { PLANKS } from '../../../knowledge/index.js'
import { withTimeout, type Position } from '../../../runtime/index.js'
import {
  countItems,
  LOOK_TIMEOUT_MS,
  noteBodyIssue,
  toVec3,
  type Block,
  type BodyContext,
} from '../../context.js'
import { awaitAbortable } from './abortable.js'
import { guardGoal } from './movement.js'

const { goals } = pathfinderPkg

const PLACE_ATTEMPTS = 3
const PLACE_RANGE = 4
const GOTO_TIMEOUT_MS = 20000
const OCCUPIED_WAIT_MS = 800
const EYE_HEIGHT = 1.6
const PLAYER_HEIGHT = 1.8
// Reference faces to try, most stable first: the block below, then the sides, then above.
const NEIGHBOURS: readonly Vec3[] = Object.freeze([
  new Vec3(0, -1, 0),
  new Vec3(1, 0, 0),
  new Vec3(-1, 0, 0),
  new Vec3(0, 0, 1),
  new Vec3(0, 0, -1),
  new Vec3(0, 1, 0),
])

// The goal can tell which face of the target is visible from a point; its typings omit this.
type PlaceGoal = InstanceType<typeof goals.GoalPlaceBlock> & {
  getFaceAndRef(from: Vec3): { face: Vec3; ref: Vec3 } | null
}
type PlaceGoalOptions = ConstructorParameters<typeof goals.GoalPlaceBlock>[2]

// Mineflayer exposes this placement variant at runtime but omits it from Bot's typings.
type PlacementBot = BodyContext['bot'] & {
  _placeBlockWithOptions(
    ref: Block,
    face: Vec3,
    options: { forceLook: 'ignore'; swingArm: 'right' },
  ): Promise<void>
}

export function isBuilt(ctx: BodyContext, p: Position, pattern: RegExp = PLANKS): boolean {
  return pattern.test(ctx.bot.blockAt(toVec3(p))?.name ?? '')
}

function findReference(ctx: BodyContext, target: Vec3): { ref: Block; face: Vec3 } | null {
  for (const offset of NEIGHBOURS) {
    const ref = ctx.bot.blockAt(target.plus(offset))
    if (ref && ref.boundingBox === 'block' && ref.name !== 'air') return { ref, face: offset.scaled(-1) }
  }
  return null
}

// Another player standing in the cell. The bot itself is excluded: GoalPlaceBlock already moves it out.
function occupiedByEntity(ctx: BodyContext, target: Vec3): boolean {
  return Object.values(ctx.bot.entities).some(
    (e) =>
      e.type === 'player' &&
      e !== ctx.bot.entity &&
      Math.floor(e.position.x) === target.x &&
      Math.floor(e.position.z) === target.z &&
      e.position.y > target.y - PLAYER_HEIGHT &&
      e.position.y < target.y + 1,
  )
}

async function placeFrom(ctx: BodyContext, ref: Block, face: Vec3): Promise<void> {
  const bot = ctx.bot as PlacementBot
  const target = ref.position.offset(0.5 + face.x * 0.5, 0.5 + face.y * 0.5, 0.5 + face.z * 0.5)
  // Wait for the turn before sending the placement. Mineflayer's own acknowledgement timer starts after the turn.
  await awaitAbortable(
    () => withTimeout(bot.lookAt(target), LOOK_TIMEOUT_MS, 'aim at build spot'),
    ctx.signal,
  )
  ctx.signal?.throwIfAborted()
  await bot._placeBlockWithOptions(ref, face, { forceLook: 'ignore', swingArm: 'right' })
}

async function tryPlace(
  ctx: BodyContext,
  target: Vec3,
  support: { ref: Block; face: Vec3 },
  pattern: RegExp,
) {
  const item = ctx.bot.inventory.items().find((i) => pattern.test(i.name))
  if (!item) return false
  const options = { range: PLACE_RANGE, LOS: true } as PlaceGoalOptions
  const goal = new goals.GoalPlaceBlock(target, ctx.bot.world, options) as PlaceGoal
  const guard = guardGoal(ctx, goal)
  try {
    await awaitAbortable(
      () => withTimeout(ctx.bot.pathfinder.goto(goal), GOTO_TIMEOUT_MS, 'reach build spot'),
      ctx.signal,
    )
    // Use the face the goal can actually see from here; fall back to the first solid neighbour.
    const visible = goal.getFaceAndRef(ctx.bot.entity.position.offset(0, EYE_HEIGHT, 0))
    const ref = visible ? ctx.bot.blockAt(visible.ref) : support.ref
    const face = visible ? visible.face.scaled(-1) : support.face
    await ctx.bot.equip(item, 'hand')
    ctx.signal?.throwIfAborted()
    if (ref) await placeFrom(ctx, ref, face)
  } catch (err) {
    // placeBlock sometimes times out waiting for the update even though the block landed; checked by the caller.
    if (!ctx.signal?.aborted) noteBodyIssue(ctx, 'placeBlock', err)
    guard.stop()
  } finally {
    guard.release()
  }
  ctx.signal?.throwIfAborted()
  return true
}

/** Places one block of `pattern` at `p`. Returns true when the block is there afterwards. */
export async function placeAt(ctx: BodyContext, p: Position, pattern: RegExp = PLANKS): Promise<boolean> {
  const target = toVec3(p)
  for (let attempt = 0; attempt < PLACE_ATTEMPTS; attempt++) {
    ctx.signal?.throwIfAborted()
    if (isBuilt(ctx, p, pattern)) return true
    const support = findReference(ctx, target)
    if (!support) return false
    if (occupiedByEntity(ctx, target)) {
      await awaitAbortable(() => ctx.clock.sleep(OCCUPIED_WAIT_MS), ctx.signal)
      continue
    }
    if (!(await tryPlace(ctx, target, support, pattern))) return false
    if (isBuilt(ctx, p, pattern)) return true
  }
  return isBuilt(ctx, p, pattern)
}

/**
 * Builds the given cells in order. Cells that fail are retried once at the end (their support may
 * exist by then).
 */
export async function buildCells(
  ctx: BodyContext,
  cells: readonly Position[],
  { shouldStop = () => false, onPlaced = () => undefined }: BuildOptions = {},
): Promise<BuildResult> {
  let placed = 0
  let queue: readonly Position[] = cells
  for (let pass = 0; pass < 2; pass++) {
    const failed: Position[] = []
    for (const cell of queue) {
      ctx.signal?.throwIfAborted()
      if (shouldStop()) return { placed, remaining: queue.filter((c) => !isBuilt(ctx, c)).length }
      if (isBuilt(ctx, cell)) continue
      if (countItems(ctx.bot, PLANKS) === 0) break
      if (await placeAt(ctx, cell)) {
        placed += 1
        onPlaced(cell)
        ctx.reportProgress?.({ placed, cell })
      } else failed.push(cell)
    }
    queue = failed
  }
  return { placed, remaining: cells.filter((c) => !isBuilt(ctx, c)).length }
}
