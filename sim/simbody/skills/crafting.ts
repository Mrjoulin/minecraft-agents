// Crafting and smelting from the recipe data of the knowledge module (K1). Crafting makes missing
// intermediates (planks, sticks, blaze powder, a table) but never gathers raw materials.
import { z } from 'zod'
import type { Missing } from '../../../src/contracts/index.js'
import { FUELS, SMELTING, type Facts, type Recipe } from '../../../src/knowledge/index.js'
import { defineSimSkill, done, refuse, stop, type Planned, type SimCtx } from '../kit.js'
import {
  addItems,
  adjustItem,
  agentOf,
  countOf,
  credit,
  gain,
  patchAgent,
  placeBlock,
  take,
  type Inventory,
  type SimState,
} from '../state.js'
import { hasStation, viewOf, type View } from './view.js'

const COUNT = z.number().int().min(1).max(256)
const PLACE_STATION_SECONDS = 2
const TABLE = 'crafting_table'
const FURNACE = 'furnace'
const AUTO_INTERMEDIATES: ReadonlySet<string> = new Set(['oak_planks', 'stick', 'blaze_powder', TABLE])
/** Recipe variants (other wood types, colours, deepslate) that SimBody does not use. */
const VARIANT_INGREDIENT =
  /^(?!oak_planks$)\w+_planks$|^(?!white_wool$)\w+_wool$|^(cobbled_deepslate|blackstone|bamboo|bamboo_block)$|_(dye|bed)$/
const ALIASES: Readonly<Record<string, string>> = {
  bed: 'white_bed',
  wool: 'white_wool',
  planks: 'oak_planks',
}

interface Working {
  readonly inventory: Inventory
  readonly produced: Inventory
  readonly runs: number
  readonly needsTable: boolean
  readonly missing: readonly Missing[]
}

interface CraftPlan {
  readonly inventory: Inventory
  readonly produced: Inventory
  readonly runs: number
  readonly placeTable: boolean
}

type Crafted =
  | { readonly ok: true; readonly plan: CraftPlan }
  | { readonly ok: false; readonly reason: string; readonly missing: readonly Missing[] }

function pickRecipe(facts: Facts, item: string): Recipe | null {
  const recipes = facts.recipe(item) ?? []
  return recipes.find((r) => r.ingredients.every((i) => !VARIANT_INGREDIENT.test(i.item))) ?? null
}

interface Env {
  readonly facts: Facts
  /** The item the caller asked for; only it and the auto-intermediates are crafted. */
  readonly top: string
}

interface CraftRequest {
  readonly item: string
  readonly n: number
}

/** Makes `target` of an item in the working inventory, crafting auto-intermediates it lacks. */
function ensure(env: Env, work: Working, item: string, target: number): Working {
  const need = target - countOf(work.inventory, item)
  if (need <= 0) return work
  const recipe = item === env.top || AUTO_INTERMEDIATES.has(item) ? pickRecipe(env.facts, item) : null
  if (!recipe) return { ...work, missing: [...work.missing, { need: item, count: need }] }
  const runs = Math.ceil(need / recipe.makes)
  const stocked = recipe.ingredients.reduce<Working>(
    (w, ing) => {
      const ready = ensure(env, w, ing.item, ing.count * runs)
      return { ...ready, inventory: adjustItem(ready.inventory, ing.item, -ing.count * runs) }
    },
    { ...work, needsTable: work.needsTable || recipe.needsTable },
  )
  const made = recipe.makes * runs
  return {
    ...stocked,
    inventory: adjustItem(stocked.inventory, item, made),
    produced: adjustItem(stocked.produced, item, made),
    runs: stocked.runs + runs,
  }
}

/** Works out what crafting `n` of `item` would consume and make, for the agent in this state. */
function planCraft(facts: Facts, state: SimState, agent: string, request: CraftRequest): Crafted {
  const { item, n } = request
  const me = agentOf(state, agent)
  if (facts.recipe(item) === null) return { ok: false, reason: `${item} is not an item`, missing: [] }
  if (pickRecipe(facts, item) === null)
    return { ok: false, reason: `${item} has no crafting recipe`, missing: [] }
  const env: Env = { facts, top: item }
  const empty: Working = { inventory: me.inventory, produced: {}, runs: 0, needsTable: false, missing: [] }
  const main = ensure(env, empty, item, countOf(me.inventory, item) + n)
  const noTable = main.needsTable && !hasStation(state, me.place, TABLE)
  const withTable = noTable ? ensure(env, main, TABLE, countOf(main.inventory, TABLE) + 1) : main
  const finished = noTable
    ? { ...withTable, inventory: adjustItem(withTable.inventory, TABLE, -1) }
    : withTable
  if (finished.missing.length > 0) {
    return { ok: false, reason: 'missing materials', missing: finished.missing }
  }
  const { inventory, produced, runs } = finished
  return { ok: true, plan: { inventory, produced, runs, placeTable: noTable } }
}

function applyCraft(state: SimState, agent: string, plan: CraftPlan): SimState {
  const hand = patchAgent(state, agent, { inventory: plan.inventory })
  const placed = plan.placeTable ? placeBlock(hand, agentOf(hand, agent).place, TABLE) : hand
  return credit(placed, plan.produced)
}

export const craft = defineSimSkill({
  name: 'craft',
  description: 'Craft an item n times from the materials you carry; makes missing planks, sticks and a table',
  args: z.object({ item: z.string().min(1), n: COUNT.default(1) }),
  failsWith: 'INTERNAL',
  failDetail: 'the crafting grid timed out',
  preconditions(ctx, args) {
    const view = viewOf(ctx)
    const crafted = planCraft(ctx.sim.facts, view.state, ctx.agent, {
      item: ALIASES[args.item] ?? args.item,
      n: args.n,
    })
    return crafted.ok ? [] : crafted.missing
  },
  plan(ctx, args) {
    const item = ALIASES[args.item] ?? args.item
    const crafted = planCraft(ctx.sim.facts, ctx.sim.state(), ctx.agent, { item, n: args.n })
    if (!crafted.ok) return refuse('TARGET_GONE', crafted.reason)
    return {
      seconds:
        crafted.plan.runs * ctx.sim.timing('craft').seconds +
        (crafted.plan.placeTable ? PLACE_STATION_SECONDS : 0),
      commit(state) {
        const now = planCraft(ctx.sim.facts, state, ctx.agent, { item, n: args.n })
        if (!now.ok) return stop('NO_MATERIAL', now.reason)
        return done(applyCraft(state, ctx.agent, now.plan), { item, made: countOf(now.plan.produced, item) })
      },
    }
  },
})

/** The item a furnace turns `input` into, from the smelting table. */
function smeltOutput(input: string): string | null {
  return Object.entries(SMELTING).find(([, inputs]) => inputs.includes(input))?.[0] ?? null
}

function fuelUnits(fuel: string, n: number): number | null {
  const perUnit = FUELS[fuel]
  return perUnit ? Math.ceil(n / perUnit) : null
}

function smeltNeeds(view: View, args: { item: string; n: number; fuel: string }): readonly Missing[] {
  const units = fuelUnits(args.fuel, args.n) ?? 0
  const furnaceHere = hasStation(view.state, view.me.place, FURNACE)
  const have = (item: string) => countOf(view.me.inventory, item)
  return [
    ...(furnaceHere || have(FURNACE) > 0 ? [] : [{ need: FURNACE }]),
    ...(have(args.item) >= args.n ? [] : [{ need: args.item, count: args.n }]),
    ...(have(args.fuel) >= units ? [] : [{ need: args.fuel, count: units }]),
  ]
}

function smeltPlan(
  ctx: SimCtx,
  args: { item: string; n: number; fuel: string },
): Planned<{ made: string; n: number }> {
  const output = smeltOutput(args.item)
  const units = fuelUnits(args.fuel, args.n)
  if (!output) return refuse('TARGET_GONE', `nothing smelts from ${args.item}`)
  if (units === null) return refuse('TARGET_GONE', `${args.fuel} is not a fuel`)
  return {
    seconds: args.n * ctx.sim.timing('smelt').seconds,
    commit(state) {
      const place = agentOf(state, ctx.agent).place
      const needsFurnace = !hasStation(state, place, FURNACE)
      const cost = addItems(addItems({}, { [args.item]: args.n }), {
        [args.fuel]: units,
        ...(needsFurnace ? { [FURNACE]: 1 } : {}),
      })
      const spent = take(state, ctx.agent, cost)
      if (!spent) return stop('NO_MATERIAL', 'ran out of materials')
      const placed = needsFurnace ? placeBlock(spent, place, FURNACE) : spent
      return done(gain(placed, ctx.agent, { [output]: args.n }), { made: output, n: args.n })
    },
  }
}

export const smelt = defineSimSkill({
  name: 'smelt',
  description: 'Smelt n of an item (raw ore, raw meat, logs...) in a furnace using a fuel',
  args: z.object({ item: z.string().min(1), n: COUNT, fuel: z.string().min(1).default('coal') }),
  failsWith: 'INTERNAL',
  failDetail: 'the furnace jammed',
  preconditions: (ctx, args) => smeltNeeds(viewOf(ctx), args),
  plan: (ctx, args) => smeltPlan(ctx, args),
})
