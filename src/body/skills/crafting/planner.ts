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

const FUEL_ITEM = 'coal'
const FUEL_EFFICIENCY = FUELS[FUEL_ITEM] ?? 8

/** First usable recipe: skips block-unpacking (x from x_block) and anything that would recurse. */
function pickRecipe(
  item: string,
  recipes: readonly Recipe[] | null,
  ancestors: ReadonlySet<string>,
): Recipe | null {
  for (const recipe of recipes ?? []) {
    const first = recipe.ingredients[0]
    if (recipe.ingredients.length === 1 && first?.item === `${item}_block`) continue
    if (recipe.ingredients.some((ing) => ancestors.has(ing.item))) continue
    return recipe
  }
  return null
}

interface Acc {
  readonly steps: CraftStep[]
  readonly raw: Map<string, number>
  smeltTotal: number
}

interface Walk {
  readonly facts: Facts
  readonly have: Readonly<Record<string, number>>
  readonly acc: Acc
}

function walk(st: Walk, item: string, need: number, ancestors: ReadonlySet<string>): void {
  const remaining = need - Math.min(st.have[item] ?? 0, need)
  const { acc } = st
  if (remaining <= 0) return
  if (ancestors.has(item)) {
    acc.raw.set(item, (acc.raw.get(item) ?? 0) + remaining)
    return
  }
  const from = SMELTING[item]?.[0]
  const recipe = from === undefined ? pickRecipe(item, st.facts.recipe(item), ancestors) : null
  if (from !== undefined) {
    acc.smeltTotal += remaining
    const next = new Set(ancestors)
    next.add(item)
    walk(st, from, remaining, next)
    acc.steps.push({ kind: 'smelt', item, from, count: remaining })
  } else if (recipe) {
    const crafts = Math.ceil(remaining / recipe.makes)
    const next = new Set(ancestors)
    next.add(item)
    for (const ing of recipe.ingredients) walk(st, ing.item, ing.count * crafts, next)
    acc.steps.push({ kind: 'craft', item, crafts, atTable: recipe.needsTable })
  } else {
    acc.raw.set(item, (acc.raw.get(item) ?? 0) + remaining)
  }
}

/** Orders a plan for `count` of `item`: intermediates first, shared fuel once, raw needs left to gather. */
export function planCraft(
  facts: Facts,
  item: string,
  count: number,
  have: Readonly<Record<string, number>> = {},
): CraftPlan {
  if (!facts.isItem(item)) return { ok: false, code: 'UNKNOWN_ITEM', message: `no item named ${item}` }
  const acc: Acc = { steps: [], raw: new Map(), smeltTotal: 0 }
  walk({ facts, have, acc }, item, count, new Set())
  const fuel = Math.ceil(acc.smeltTotal / FUEL_EFFICIENCY)
  if (fuel > 0) {
    const need = fuel - Math.min(have[FUEL_ITEM] ?? 0, fuel)
    if (need > 0) acc.raw.set(FUEL_ITEM, (acc.raw.get(FUEL_ITEM) ?? 0) + need)
  }
  const raw = [...acc.raw]
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, n]): RawNeed => ({ item: name, count: n }))
  return { ok: true, steps: acc.steps, raw }
}
