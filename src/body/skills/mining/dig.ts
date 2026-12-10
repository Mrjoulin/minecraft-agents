// Shared digging helpers for the mining skills: pick and equip the best tool, dig one block, or
// collect it with the collectblock plugin, and always leave the pathfinder/digging state clean.
import { withTimeout, errorMessage, type Position } from '../../../runtime/index.js'
import { Vec3 } from 'vec3'
import pathfinderPkg from 'mineflayer-pathfinder'
import type { Block, BodyContext } from '../../context.js'
import { noteBodyIssue } from '../../context.js'
import { awaitAbortable } from '../prototype/abortable.js'
import { guardGoal } from '../prototype/movement.js'
import { isAir, isLiquid } from './blocks.js'
import { chooseTool, type InventoryTool, type ToolChoice, type ToolFacts } from './tools.js'

const { goals } = pathfinderPkg

const DIG_TIMEOUT_MS = 30_000
const EQUIP_TIMEOUT_MS = 5_000
const CANCEL_TIMEOUT_MS = 3_000
const WALK_TIMEOUT_MS = 30_000
const DRY_LIQUID_COST = 1000

interface DryMovements {
  liquidCost: number
  canSwim: boolean
  maxDropDown: number
}

/** Runs mining movement with water and lava made very expensive, then restores the pathfinder. */
export async function withDryMovements<T>(ctx: BodyContext, run: () => Promise<T>): Promise<T> {
  // The pathfinder's runtime object has these fields; its type declarations omit them.
  const movements = ctx.bot.pathfinder.movements as unknown as DryMovements
  const previous = {
    liquidCost: movements.liquidCost,
    canSwim: movements.canSwim,
    maxDropDown: movements.maxDropDown,
  }
  movements.liquidCost = DRY_LIQUID_COST
  movements.canSwim = false
  movements.maxDropDown = 1
  try {
    return await run()
  } finally {
    movements.liquidCost = previous.liquidCost
    movements.canSwim = previous.canSwim
    movements.maxDropDown = previous.maxDropDown
  }
}

export type ToolResult =
  | { readonly ok: true; readonly choice: ToolChoice<InventoryTool> & { item: InventoryTool | null } }
  | { readonly ok: false; readonly detail: string }

/** Block facts from minecraft-data; unknown names behave as hand-breakable blocks. */
function blockFacts(ctx: BodyContext, blockName: string): ToolFacts {
  const info = ctx.bot.registry.blocksByName[blockName]
  const requiredToolIds = info?.harvestTools
    ? new Set(Object.keys(info.harvestTools).map(Number))
    : new Set<number>()
  return { name: blockName, material: info?.material ?? null, requiredToolIds }
}

/** True when the carried tools can harvest `blockName`, so digging it drops an item. */
export function canHarvest(ctx: BodyContext, blockName: string): boolean {
  const choice = chooseTool(blockFacts(ctx, blockName), ctx.bot.inventory.items())
  return choice.item !== null || !choice.required
}

/** Equips the fastest tool that can harvest `blockName`; returns the choice for result details. */
export async function equipFor(ctx: BodyContext, blockName: string): Promise<ToolResult> {
  const choice = chooseTool(blockFacts(ctx, blockName), ctx.bot.inventory.items())
  const item = choice.item
  if (item === null) {
    if (choice.required) return { ok: false, detail: `No ${choice.kind ?? 'tool'} can harvest ${blockName}` }
    return { ok: true, choice }
  }
  if (ctx.bot.heldItem?.name === item.name) return { ok: true, choice }
  try {
    await awaitAbortable(
      () => withTimeout(ctx.bot.equip(item, 'hand'), EQUIP_TIMEOUT_MS, 'equip mining tool'),
      ctx.signal,
    )
    return { ok: true, choice }
  } catch (err) {
    if (ctx.signal?.aborted) return { ok: false, detail: 'Mining cancelled' }
    noteBodyIssue(ctx, 'mining.equip', err)
    return { ok: false, detail: `Could not equip ${item.name}: ${String(err)}` }
  }
}

async function cancelCollect(ctx: BodyContext): Promise<void> {
  try {
    // Cancel first so the plugin registers its finish listener, then clear the stop latch now.
    const cancelling = ctx.bot.collectBlock.cancelTask()
    ctx.bot.pathfinder.setGoal(null)
    ctx.bot.stopDigging()
    await withTimeout(cancelling, CANCEL_TIMEOUT_MS, 'mining.cancel')
  } catch (err) {
    noteBodyIssue(ctx, 'mining.cancel', err)
    dropStrayTargets(ctx)
  }
}

/**
 * A task that never finishes keeps its targets, and the plugin then keeps steering the bot towards them
 * (`mining.cancel timed out`). Its target list is private, so empty it through the runtime object.
 */
function dropStrayTargets(ctx: BodyContext): void {
  const plugin = ctx.bot.collectBlock as unknown as { targets?: { clear?: () => void } }
  plugin.targets?.clear?.()
  ctx.bot.pathfinder.setGoal(null)
}

/** Digs one block with the best tool; drops are picked up by walking over them later. */
async function digBlock(ctx: BodyContext, block: Block): Promise<boolean> {
  const tool = await equipFor(ctx, block.name)
  if (!tool.ok) return false
  try {
    await awaitAbortable(
      () => withTimeout(ctx.bot.dig(block), DIG_TIMEOUT_MS, `dig ${block.name}`),
      ctx.signal,
    )
    return true
  } catch (err) {
    if (!ctx.signal?.aborted) noteBodyIssue(ctx, 'mining.dig', err)
    ctx.bot.stopDigging()
    ctx.bot.pathfinder.setGoal(null)
    return false
  }
}

/** Mines and picks up one block with the collectblock plugin. */
export async function collectBlock(ctx: BodyContext, block: Block): Promise<boolean> {
  const tool = await equipFor(ctx, block.name)
  if (!tool.ok) return false
  const liquid = watchForLiquid(ctx)
  try {
    const outcome = await awaitAbortable(
      () =>
        Promise.race([
          withTimeout(
            ctx.bot.collectBlock.collect(block, { ignoreNoPath: true }),
            DIG_TIMEOUT_MS,
            `collect ${block.name}`,
          ).then(() => 'done' as const),
          liquid.promise,
        ]),
      ctx.signal,
    )
    if (outcome === 'liquid') {
      await cancelCollect(ctx)
      return false
    }
    ctx.signal?.throwIfAborted()
    return true
  } catch (err) {
    if (!ctx.signal?.aborted) noteBodyIssue(ctx, 'mining.collect', err)
    await cancelCollect(ctx)
    return false
  } finally {
    liquid.stop()
  }
}

interface LiquidWatch {
  readonly promise: Promise<'liquid'>
  stop(): void
}

/** Resolves as soon as the bot's feet or head enter a liquid, so a path can be abandoned. */
function watchForLiquid(ctx: BodyContext): LiquidWatch {
  let timer: NodeJS.Timeout | undefined
  const promise = new Promise<'liquid'>((resolve) => {
    timer = setInterval(() => {
      const feet = ctx.bot.entity.position
      const footBlock = ctx.bot.blockAt(feet)
      const headBlock = ctx.bot.blockAt(feet.offset(0, 1, 0))
      const inLiquid =
        (footBlock !== null && isLiquid(footBlock.name)) || (headBlock !== null && isLiquid(headBlock.name))
      if (!inLiquid) return
      if (timer) clearInterval(timer)
      resolve('liquid')
    }, 100)
  })
  return {
    promise,
    stop: () => {
      if (timer) clearInterval(timer)
    },
  }
}

/** Digs the block at a position, if there is one; air counts as already dug. */
export async function digAt(ctx: BodyContext, position: Position): Promise<boolean> {
  const block = ctx.bot.blockAt(new Vec3(position.x, position.y, position.z))
  if (!block) return false
  if (isAir(block.name)) return true
  return digBlock(ctx, block)
}

/** Walks to an exact block position; aborts on the signal and always clears the goal. */
export async function walkTo(ctx: BodyContext, target: Position, label = 'mining walk'): Promise<boolean> {
  return walkWithGoal(ctx, new goals.GoalBlock(target.x, target.y, target.z), label)
}

/** Walks to within `range` blocks of a position. */
export async function walkNear(
  ctx: BodyContext,
  target: Position,
  range = 3,
  label = 'mining walk near',
): Promise<boolean> {
  return walkWithGoal(ctx, new goals.GoalNear(target.x, target.y, target.z, range), label)
}

async function walkWithGoal(
  ctx: BodyContext,
  goal: InstanceType<typeof goals.GoalBlock> | InstanceType<typeof goals.GoalNear>,
  label: string,
): Promise<boolean> {
  const guard = guardGoal(ctx, goal)
  const liquid = watchForLiquid(ctx)
  try {
    const walk = withTimeout(ctx.bot.pathfinder.goto(goal), WALK_TIMEOUT_MS, label).then(
      () => ({ ok: true as const }),
      (err: unknown) => ({ ok: false as const, err }),
    )
    const outcome = await awaitAbortable(() => Promise.race([walk, liquid.promise]), ctx.signal)
    if (outcome === 'liquid') {
      guard.stop()
      return false
    }
    if (!outcome.ok) {
      ctx.onPathError(errorMessage(outcome.err))
      return false
    }
    return !ctx.signal?.aborted
  } catch (err) {
    if (!ctx.signal?.aborted) ctx.onPathError(errorMessage(err))
    return false
  } finally {
    liquid.stop()
    guard.release()
    guard.stop()
  }
}
