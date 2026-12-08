// Craft planning over the fact tools: turns "n of item" into ordered craft and smelt steps plus the
// raw materials that must be gathered elsewhere. It plans only; gathering is another skill's job.
import { FUELS, SMELTING, type Facts, type Recipe } from '../../../knowledge/index.js'

type CraftStep =
  | { readonly kind: 'craft'; readonly item: string; readonly crafts: number; readonly atTable: boolean }
  | { readonly kind: 'smelt'; readonly item: string; readonly from: string; readonly count: number }

interface RawNeed {
  readonly item: string
  readonly count: number
}

export type CraftPlan =
  | { readonly ok: true; readonly steps: readonly CraftStep[]; readonly raw: readonly RawNeed[] }
  | { readonly ok: false; readonly code: 'UNKNOWN_ITEM'; readonly message: string }

/** What the agent carries: a name-to-count record, or a lookup function. */
export type Held = Readonly<Record<string, number>> | ((item: string) => number)

const FUEL_ITEM = 'coal'
const FUEL_ITEMS = [FUEL_ITEM, 'charcoal'] as const
const FUEL_EFFICIENCY = FUELS[FUEL_ITEM] ?? 8
/** How deep "could this be made from what is carried" looks; wood to planks to sticks to a tool is 3. */
const OBTAIN_DEPTH = 4
/** Variant ingredients (many recipes differ only in the wood or stone kind) the plan falls back to. */
const DEFAULT_VARIANTS: ReadonlySet<string> = new Set(['oak_planks', 'oak_log', 'cobblestone'])

interface Walk {
  readonly facts: Facts
  readonly held: (item: string) => number
  readonly steps: CraftStep[]
  readonly raw: Map<string, number>
  readonly used: Map<string, number>
  smeltTotal: number
}

function heldFn(held: Held): (item: string) => number {
  return typeof held === 'function' ? held : (item) => held[item] ?? 0
}

function available(st: Pick<Walk, 'held' | 'used'>, item: string): number {
  return Math.max(0, st.held(item) - (st.used.get(item) ?? 0))
}

/** True when `ingredient` is a storage form of `item` (hay_block of wheat): it is made from `item` alone. */
function packs(facts: Facts, ingredient: string, item: string): boolean {
  return (facts.recipe(ingredient) ?? []).some(
    (recipe) => recipe.ingredients.length === 1 && recipe.ingredients[0]?.item === item,
  )
}

/**
 * Recipes that unpack a storage block (x from x_block, wheat from hay_block) or would recurse are not
 * used to make an item: the missing item itself is what has to be gathered.
 */
function usableRecipes(facts: Facts, item: string, ancestors: ReadonlySet<string>): Recipe[] {
  return (facts.recipe(item) ?? []).filter((recipe) => {
    const only = recipe.ingredients.length === 1 ? recipe.ingredients[0] : undefined
    // Unpacking turns one storage block into many items; packing (9 ingots to a block) stays usable.
    const unpacks = only !== undefined && only.count === 1 && recipe.makes > 1
    if (unpacks && (only.item === `${item}_block` || packs(facts, only.item, item))) return false
    return !recipe.ingredients.some((ing) => ancestors.has(ing.item))
  })
}

function canObtain(st: Walk, item: string, need: number, depth: number): boolean {
  const held = available(st, item)
  if (held >= need) return true
  if (depth <= 0) return false
  const remaining = need - held
  const from = SMELTING[item]
  if (from) return from.some((source) => canObtain(st, source, remaining, depth - 1))
  return usableRecipes(st.facts, item, new Set()).some((recipe) => {
    const crafts = Math.ceil(remaining / recipe.makes)
    return recipe.ingredients.every((ing) => canObtain(st, ing.item, ing.count * crafts, depth - 1))
  })
}

/** The variant that carried items can make, else a plain default one, else the first. */
function chooseRecipe(
  st: Walk,
  item: string,
  remaining: number,
  ancestors: ReadonlySet<string>,
): Recipe | null {
  const usable = usableRecipes(st.facts, item, ancestors)
  const makeable = usable.find((recipe) => {
    const crafts = Math.ceil(remaining / recipe.makes)
    return recipe.ingredients.every((ing) => canObtain(st, ing.item, ing.count * crafts, OBTAIN_DEPTH))
  })
  const plain = usable.find((recipe) => recipe.ingredients.some((ing) => DEFAULT_VARIANTS.has(ing.item)))
  return makeable ?? plain ?? usable[0] ?? null
}

/** The furnace input to use: one that is carried, else the first listed. */
export function smeltInputFor(item: string, held: (name: string) => number): string | undefined {
  const inputs = SMELTING[item]
  return inputs?.find((input) => held(input) > 0) ?? inputs?.[0]
}

function addRaw(st: Walk, item: string, count: number): void {
  st.raw.set(item, (st.raw.get(item) ?? 0) + count)
}

function walk(st: Walk, item: string, need: number, ancestors: ReadonlySet<string>): void {
  const taken = Math.min(available(st, item), need)
  st.used.set(item, (st.used.get(item) ?? 0) + taken)
  const remaining = need - taken
  if (remaining <= 0) return
  if (ancestors.has(item)) {
    addRaw(st, item, remaining)
    return
  }
  const from = smeltInputFor(item, st.held)
  const recipe = from === undefined ? chooseRecipe(st, item, remaining, ancestors) : null
  const next = new Set(ancestors).add(item)
  if (from !== undefined) {
    st.smeltTotal += remaining
    walk(st, from, remaining, next)
    st.steps.push({ kind: 'smelt', item, from, count: remaining })
  } else if (recipe) {
    const crafts = Math.ceil(remaining / recipe.makes)
    for (const ing of recipe.ingredients) walk(st, ing.item, ing.count * crafts, next)
    st.steps.push({ kind: 'craft', item, crafts, atTable: recipe.needsTable })
  } else {
    addRaw(st, item, remaining)
  }
}

function addFuel(st: Walk): void {
  const fuel = Math.ceil(st.smeltTotal / FUEL_EFFICIENCY)
  if (fuel <= 0) return
  const carried = FUEL_ITEMS.reduce((sum, name) => sum + available(st, name), 0)
  if (fuel > carried) addRaw(st, FUEL_ITEM, fuel - carried)
}

/**
 * Orders a plan for `count` of `item`: intermediates first, shared fuel once. Carried items are spent
 * before anything is planned, so `raw` is what is still missing and must be gathered elsewhere.
 */
export function planCraft(facts: Facts, item: string, count: number, held: Held = {}): CraftPlan {
  return planCraftAll(facts, [{ item, count }], held)
}

/** Plans several items in order from one shared inventory, so no carried item is counted twice. */
export function planCraftAll(facts: Facts, targets: readonly RawNeed[], held: Held = {}): CraftPlan {
  const unknown = targets.find((t) => !facts.isItem(t.item))
  if (unknown) return { ok: false, code: 'UNKNOWN_ITEM', message: `no item named ${unknown.item}` }
  const st: Walk = {
    facts,
    held: heldFn(held),
    steps: [],
    raw: new Map(),
    used: new Map(),
    smeltTotal: 0,
  }
  for (const target of targets) walk(st, target.item, target.count, new Set())
  addFuel(st)
  const raw = [...st.raw]
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, n]): RawNeed => ({ item: name, count: n }))
  return { ok: true, steps: st.steps, raw }
}
