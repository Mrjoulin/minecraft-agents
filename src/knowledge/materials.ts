// Materials tool (task K2): which raw materials are still missing to make n of an item, given an
// inventory. A wiki-style lookup over game facts; it reports what is needed, never how or where
// to gather it (experiment rule 2).
import { z } from 'zod'
import { FUELS, SMELTING } from './extra-sources.js'
import type { Facts, Ingredient, Recipe } from './facts.js'
import type { LookupTool } from './tool.js'

const DEFAULT_FUEL = 'coal'

export type MaterialsResult =
  | { readonly ok: true; readonly missing: readonly Ingredient[] }
  | {
      readonly ok: false
      readonly code: 'UNKNOWN_ITEM' | 'BAD_COUNT' | 'RECIPE_CYCLE'
      readonly message: string
    }

export type Inventory = Readonly<Record<string, number>>

export const MaterialsArgsSchema = z.object({
  item: z.string().min(1).max(64),
  n: z.number().int().min(1).max(10_000),
  inventory: z.record(z.string(), z.number().int().min(0)).default({}),
})
export type MaterialsArgs = z.infer<typeof MaterialsArgsSchema>

interface Ctx {
  readonly facts: Facts
  readonly supply: Map<string, number>
  readonly missing: Map<string, number>
  readonly path: readonly string[]
}

const bad = (code: 'UNKNOWN_ITEM' | 'BAD_COUNT' | 'RECIPE_CYCLE', name: string): MaterialsResult => ({
  ok: false,
  code,
  message:
    code === 'UNKNOWN_ITEM'
      ? `no such item: ${name}`
      : code === 'BAD_COUNT'
        ? `count must be a whole number from 1 to 10000, got ${name}`
        : `the recipe data for ${name} contains a cycle`,
})

const addNeed = (m: Map<string, number>, item: string, count: number) =>
  m.set(item, (m.get(item) ?? 0) + count)

/** True for packing recipes (x from a x_block, e.g. 9 raw_iron from one raw_iron_block): the game
 * data lists both directions, and unpacking would make a packed block the "raw material". */
function isUnpacking(item: string, recipe: Recipe): boolean {
  return recipe.ingredients.length === 1 && recipe.ingredients[0]?.item === `${item}_block`
}

/**
 * One craft recipe that neither unpacks a block nor loops back into an ancestor item; first
 * listed wins ties. Null when the item has no usable recipe, which makes it a leaf of this walk.
 */
function pickRecipe(ctx: Ctx, item: string): Recipe | null {
  const recipes = ctx.facts.recipe(item)
  if (!recipes || recipes.length === 0) return null
  const usable = recipes.filter(
    (r) => !isUnpacking(item, r) && !r.ingredients.some((i) => ctx.path.includes(i.item)),
  )
  return usable[0] ?? null
}

function expandSmelt(ctx: Ctx, from: string, need: number): MaterialsResult | null {
  const inputs = expand(ctx, from, need)
  if (inputs) return inputs
  const rate = FUELS[DEFAULT_FUEL]
  return rate !== undefined && rate > 0 ? expand(ctx, DEFAULT_FUEL, Math.ceil(need / rate)) : null
}

function expandRecipe(ctx: Ctx, recipe: Recipe, need: number): MaterialsResult | null {
  const crafts = Math.ceil(need / recipe.makes)
  for (const ing of recipe.ingredients) {
    const r = expand(ctx, ing.item, ing.count * crafts)
    if (r) return r
  }
  return null
}

function expand(ctx: Ctx, item: string, count: number): MaterialsResult | null {
  if (!ctx.facts.isItem(item)) return bad('UNKNOWN_ITEM', item)
  const have = ctx.supply.get(item) ?? 0
  const need = Math.max(0, count - have)
  ctx.supply.set(item, Math.max(0, have - count))
  if (need === 0) return null
  if (ctx.path.includes(item)) return bad('RECIPE_CYCLE', item)
  const next: Ctx = { ...ctx, path: [...ctx.path, item] }
  const smeltFrom = SMELTING[item]?.[0]
  if (smeltFrom !== undefined) return expandSmelt(next, smeltFrom, need)
  const recipe = pickRecipe(next, item)
  if (recipe === null) {
    addNeed(ctx.missing, item, need)
    return null
  }
  return expandRecipe(next, recipe, need)
}

/** Creates the `materials` lookup and its LLM-facing tool over a fact source. */
export function createMaterials(facts: Facts) {
  const materials = (item: string, n: number, inventory: Inventory = {}): MaterialsResult => {
    if (!Number.isInteger(n) || n < 1 || n > 10_000) return bad('BAD_COUNT', String(n))
    const ctx: Ctx = {
      facts,
      supply: new Map(Object.entries(inventory)),
      missing: new Map(),
      path: [],
    }
    const failed = expand(ctx, item, n)
    if (failed) return failed
    const missing = [...ctx.missing]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([item, count]) => Object.freeze({ item, count }))
    return Object.freeze({ ok: true, missing: Object.freeze(missing) })
  }
  const tool: LookupTool<MaterialsArgs> = {
    name: 'materials',
    description:
      'Raw materials still missing to make n of an item, given an inventory. Reports facts, not gathering advice.',
    args: MaterialsArgsSchema,
    run: ({ item, n, inventory }) => materials(item, n, inventory),
  }
  return Object.freeze({ materials, tool })
}
