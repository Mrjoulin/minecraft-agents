import { LOGS, PLANKS, PLANKS_PER_LOG } from '../../../knowledge/index.js'
import type { Position } from '../../../runtime/index.js'
import { countItems, type Block, noteBodyIssue, toVec3, type BodyContext } from '../../context.js'
import { craftInInventory } from '../../inventory-craft.js'
import { goNear } from './movement.js'
import { awaitAbortable } from './abortable.js'

const CRAFT_ATTEMPTS = 3
const CRAFT_RETRY_MS = 700

type Recipe = ReturnType<BodyContext['bot']['recipesFor']>[number]

/** A craft sometimes fails on a late server answer; stand still and retry. */
export async function craftWithRetry(ctx: BodyContext, recipe: Recipe, table: Block | null): Promise<void> {
  for (let attempt = 1; attempt <= CRAFT_ATTEMPTS; attempt++) {
    ctx.signal?.throwIfAborted()
    ctx.bot.pathfinder.setGoal(null)
    try {
      if (table) await ctx.bot.craft(recipe, 1, table)
      else await craftInInventory(ctx, recipe)
      return
    } catch (err) {
      ctx.signal?.throwIfAborted()
      if (attempt === CRAFT_ATTEMPTS) throw err
      await awaitAbortable(() => ctx.clock.sleep(CRAFT_RETRY_MS), ctx.signal)
    }
  }
}

async function craftPlanksFrom(ctx: BodyContext, logName: string, crafts: number): Promise<boolean> {
  const plank = ctx.bot.registry.itemsByName[logName.replace(/_log$/, '_planks')]
  // One craft per log: batch crafts fail with "missing ingredient" when stacks shift mid-craft.
  for (let i = 0; i < crafts; i++) {
    ctx.signal?.throwIfAborted()
    const recipe = plank ? ctx.bot.recipesFor(plank.id, null, 1, null)[0] : undefined
    if (!recipe) return false
    try {
      await craftWithRetry(ctx, recipe, null)
    } catch (err) {
      ctx.signal?.throwIfAborted()
      noteBodyIssue(ctx, 'craftPlanks', err)
      return false
    }
  }
  return true
}

/** Crafts planks from carried logs (2x2 inventory recipe) until `wanted` planks are held. */
export async function craftPlanks(ctx: BodyContext, wanted: number): Promise<number> {
  for (const log of ctx.bot.inventory.items().filter((i) => LOGS.test(i.name))) {
    const missing = wanted - countItems(ctx.bot, PLANKS)
    if (missing <= 0) break
    await craftPlanksFrom(ctx, log.name, Math.min(log.count, Math.ceil(missing / PLANKS_PER_LOG)))
  }
  return countItems(ctx.bot, PLANKS)
}

/** Crafts an item that needs a crafting table standing at `tablePos`. */
export async function craftAtTable(ctx: BodyContext, itemName: string, tablePos: Position): Promise<boolean> {
  const item = ctx.bot.registry.itemsByName[itemName]
  const table = ctx.bot.blockAt(toVec3(tablePos))
  if (!item || table?.name !== 'crafting_table') return false
  await goNear(ctx, tablePos, 2)
  const recipe = ctx.bot.recipesFor(item.id, null, 1, table)[0]
  if (!recipe) return false
  await craftWithRetry(ctx, recipe, table)
  return true
}

/** Crafts one crafting table from planks in the inventory. */
export async function craftTable(ctx: BodyContext): Promise<boolean> {
  const table = ctx.bot.registry.itemsByName.crafting_table
  const recipe = table ? ctx.bot.recipesFor(table.id, null, 1, null)[0] : undefined
  if (!recipe) return false
  await craftWithRetry(ctx, recipe, null)
  return true
}
