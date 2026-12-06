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

// The shape of the real `craft` and `smelt` (`src/body/skills/crafting/skill.ts` on s4-crafting).
const CraftArgs = z.object({
  item: z.string().min(1).max(64),
  count: z.number().int().min(1).max(10_000),
})
/** The real `smelt` always burns coal. */
const SMELT_FUEL = 'coal'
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
  description: 'Craft count of item from raw materials, making intermediate items and smelting as needed',
  args: CraftArgs,
  failsWith: 'INTERNAL',
  failDetail: 'the crafting grid timed out',
  preconditions(ctx, args) {
    const view = viewOf(ctx)
    const crafted = planCraft(ctx.sim.facts, view.state, ctx.agent, {
      item: ALIASES[args.item] ?? args.item,
      n: args.count,
    })
    return crafted.ok ? [] : crafted.missing
  },
  plan(ctx, args) {
    const item = ALIASES[args.item] ?? args.item
    const crafted = planCraft(ctx.sim.facts, ctx.sim.state(), ctx.agent, { item, n: args.count })
    if (!crafted.ok) return refuse('TARGET_GONE', crafted.reason)
    return {
      seconds:
        crafted.plan.runs * ctx.sim.timing('craft').seconds +
        (crafted.plan.placeTable ? PLACE_STATION_SECONDS : 0),
      commit(state) {
        const now = planCraft(ctx.sim.facts, state, ctx.agent, { item, n: args.count })
        if (!now.ok) return stop('NO_MATERIAL', now.reason)
        return done(applyCraft(state, ctx.agent, now.plan), { item, made: countOf(now.plan.produced, item) })
      },
    }
  },
})

/** The input a furnace turns into `output`: the first one listed, as the real `smelt` does. */
function smeltInput(output: string): string | null {
  return SMELTING[output]?.[0] ?? null
}

function fuelUnits(n: number): number {
  return Math.ceil(n / (FUELS[SMELT_FUEL] ?? 1))
}

function smeltNeeds(view: View, input: string, count: number): readonly Missing[] {
  const units = fuelUnits(count)
  const furnaceHere = hasStation(view.state, view.me.place, FURNACE)
  const have = (item: string) => countOf(view.me.inventory, item)
  return [
    ...(furnaceHere || have(FURNACE) > 0 ? [] : [{ need: FURNACE }]),
    ...(have(input) >= count ? [] : [{ need: input, count }]),
    ...(have(SMELT_FUEL) >= units ? [] : [{ need: SMELT_FUEL, count: units }]),
  ]
}

function smeltPlan(ctx: SimCtx, args: z.infer<typeof CraftArgs>): Planned<{ made: string; smelted: number }> {
  const input = smeltInput(args.item)
  if (!input) return refuse('TARGET_GONE', `no furnace recipe for ${args.item}`)
  const units = fuelUnits(args.count)
  return {
    seconds: args.count * ctx.sim.timing('smelt').seconds,
    commit(state) {
      const place = agentOf(state, ctx.agent).place
      const needsFurnace = !hasStation(state, place, FURNACE)
      const cost = addItems(addItems({}, { [input]: args.count }), {
        [SMELT_FUEL]: units,
        ...(needsFurnace ? { [FURNACE]: 1 } : {}),
      })
      const spent = take(state, ctx.agent, cost)
      if (!spent) return stop('NO_MATERIAL', 'ran out of materials')
      const placed = needsFurnace ? placeBlock(spent, place, FURNACE) : spent
      return done(gain(placed, ctx.agent, { [args.item]: args.count }), {
        made: args.item,
        smelted: args.count,
      })
    },
  }
}

export const smelt = defineSimSkill({
  name: 'smelt',
  description: 'Smelt count of item in a furnace from its raw input, burning coal as fuel',
  args: CraftArgs,
  failsWith: 'INTERNAL',
  failDetail: 'the furnace jammed',
  preconditions(ctx, args) {
    const input = smeltInput(args.item)
    return input ? smeltNeeds(viewOf(ctx), input, args.count) : []
  },
  plan: (ctx, args) => smeltPlan(ctx, args),
})
