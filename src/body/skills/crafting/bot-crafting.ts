// The Mineflayer adapter for the craft and smelt skills: implements CraftingContext on the bot.
// Crafts without a table go through craftInInventory (bot.craft races the server in the 2x2 grid);
// table crafts go through craftWithRetry after walking to, or setting down, a table.
import { noteBodyIssue, type BodyContext } from '../../context.js'
import { craftWithRetry } from '../prototype/index.js'
import type { CraftingContext } from './skill.js'
import { smeltItems } from './smelting.js'
import { canProvideTable, ensureTable, tableInReach } from './stations.js'

type Recipe = ReturnType<BodyContext['bot']['recipesFor']>[number]

function countItem(ctx: BodyContext, name: string): number {
  return ctx.bot.inventory
    .items()
    .filter((item) => item.name === name)
    .reduce((sum, item) => sum + item.count, 0)
}

function recipeFor(
  ctx: BodyContext,
  item: string,
  table: Parameters<typeof ctx.bot.recipesFor>[3],
): Recipe | null {
  const info = ctx.bot.registry.itemsByName[item]
  return info ? (ctx.bot.recipesFor(info.id, null, 1, table)[0] ?? null) : null
}

/** One recipe unit per call, as bulk crafts fail with "missing ingredient". */
async function craftUnits(
  ctx: BodyContext,
  item: string,
  crafts: number,
  atTable: boolean,
): Promise<boolean> {
  const table = atTable ? await ensureTable(ctx) : null
  if (atTable && !table) return false
  for (let done = 0; done < crafts; done++) {
    ctx.signal?.throwIfAborted()
    const recipe = recipeFor(ctx, item, table)
    if (!recipe) return false
    await craftWithRetry(ctx, recipe, table)
  }
  return true
}

/** Turns an expected failure (a missing ingredient, a stuck window) into a result; cancellation still throws. */
async function attempt<T>(ctx: BodyContext, where: string, fallback: T, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    ctx.signal?.throwIfAborted()
    noteBodyIssue(ctx, where, err)
    return fallback
  }
}

/** The crafting context for one skill run on this bot. */
export function createBotCraftingContext(ctx: BodyContext): CraftingContext {
  return {
    countItem: (name) => countItem(ctx, name),
    hasTableNearby: () => canProvideTable(ctx),
    tableInReach: () => tableInReach(ctx),
    craft: (item, crafts, atTable) =>
      attempt(ctx, `craft ${item}`, false, () => craftUnits(ctx, item, crafts, atTable)),
    smelt: (item, from, count) => attempt(ctx, `smelt ${item}`, 0, () => smeltItems(ctx, item, from, count)),
  }
}
