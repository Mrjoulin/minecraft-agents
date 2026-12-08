// The craft and smelt skills (S4): the planner decides the steps; the body only counts, crafts and
// smelts over a small CraftingContext (the Mineflayer adapter is `bot-crafting.ts`). The skill never
// gathers raw materials itself.
import { z } from 'zod'
import { failed, succeeded, type SkillSpec, type Missing } from '../../../contracts/index.js'
import { FUELS, type Facts } from '../../../knowledge/index.js'
import { planSeconds, smeltSeconds } from './estimate.js'
import { planCraft, planCraftAll, smeltInputFor, type CraftPlan } from './planner.js'

/** What the skills need from the body; an in-memory mock satisfies it in tests. */
export interface CraftingContext {
  /** How many of the named item the agent holds. */
  countItem(name: string): number
  /**
   * True when a crafting table is available for a table craft: one stands within reach, or the agent
   * can set one down (holds one or can make one from carried wood).
   */
  hasTableNearby(): boolean
  /** True when a table already stands within walking reach or is carried, so none has to be made. */
  tableInReach(): boolean
  /** Crafts `crafts` single units of `item` (at a table when asked); false when it did not happen. */
  craft(item: string, crafts: number, atTable: boolean): Promise<boolean>
  /** Smelts `count` of `from` into `item`, burning fuel; returns how many were actually smelted. */
  smelt(item: string, from: string, count: number): Promise<number>
}

const CraftArgsSchema = z.object({
  item: z.string().min(1).max(64),
  count: z.number().int().min(1).max(10_000),
})
type CraftArgs = z.infer<typeof CraftArgsSchema>

interface CraftOut {
  readonly crafted: number
  readonly steps: number
}

/** The plan already spends what is carried, so what it lists as raw is exactly what is missing. */
function rawShortfalls(raw: readonly { readonly item: string; readonly count: number }[]): Missing[] {
  return raw.map(({ item, count }) => ({ need: item, count }))
}

const heldBy = (ctx: CraftingContext) => (item: string) => ctx.countItem(item)
const TABLE = 'crafting_table'

/**
 * The plan for `args`. When it needs a table and none is in reach, the body will make one first, so the
 * table is planned too: its planks come out of the same wood, and a shortfall shows before any craft.
 */
function planFor(facts: Facts, ctx: CraftingContext, args: CraftArgs): CraftPlan {
  const plan = planCraft(facts, args.item, args.count, heldBy(ctx))
  const atTable = plan.ok && plan.steps.some((s) => s.kind === 'craft' && s.atTable)
  if (!atTable || args.item === TABLE || ctx.tableInReach()) return plan
  return planCraftAll(facts, [{ item: TABLE, count: 1 }, args], heldBy(ctx))
}

/** Crafts any item from raw materials: intermediates, furnace work and the table step included. */
export function createCraftSkill(facts: Facts): SkillSpec<CraftingContext, CraftArgs, CraftOut> {
  return {
    name: 'craft',
    description: 'Craft count of item from raw materials, making intermediate items and smelting as needed',
    args: CraftArgsSchema,
    preconditions(ctx, args) {
      const plan = planFor(facts, ctx, args)
      if (!plan.ok) return [{ need: args.item }]
      const missing = rawShortfalls(plan.raw)
      if (plan.steps.some((s) => s.kind === 'craft' && s.atTable) && !ctx.hasTableNearby())
        missing.push({ need: 'crafting_table' })
      return missing
    },
    estimate: (ctx, args) => ({ seconds: planSeconds(planFor(facts, ctx, args)) }),
    async run(ctx, args, signal) {
      const started = Date.now()
      const took = () => Date.now() - started
      const plan = planFor(facts, ctx, args)
      if (!plan.ok) return failed('INTERNAL', plan.message, took())
      const missing = rawShortfalls(plan.raw)
      if (missing.length > 0)
        return failed(
          'NO_MATERIAL',
          `missing raw materials: ${missing.map((m) => `${m.count} ${m.need}`).join(', ')}`,
          took(),
        )
      for (const step of plan.steps) {
        if (signal.aborted) return failed('CANCELLED', `cancelled before ${step.kind} ${step.item}`, took())
        if (step.kind === 'craft') {
          if (!(await ctx.craft(step.item, step.crafts, step.atTable)))
            return failed(
              'NO_MATERIAL',
              `crafting ${step.item} failed: ingredients gone or unreachable`,
              took(),
            )
        } else {
          const smelted = await ctx.smelt(step.item, step.from, step.count)
          if (smelted < step.count)
            return failed('NO_MATERIAL', `smelted ${smelted}/${step.count} ${step.item}`, took())
        }
      }
      return succeeded({ crafted: args.count, steps: plan.steps.length }, took())
    },
  }
}

const FUEL_ITEM = 'coal'
const ALT_FUEL_ITEM = 'charcoal'
const FUEL_EFFICIENCY = FUELS[FUEL_ITEM] ?? 8

interface SmeltOut {
  readonly smelted: number
}

/** Smelts count of an item in a furnace from its listed input, using coal as fuel. */
export function createSmeltSkill(): SkillSpec<CraftingContext, CraftArgs, SmeltOut> {
  return {
    name: 'smelt',
    description: 'Smelt count of item in a furnace from its raw input, burning coal as fuel',
    args: CraftArgsSchema,
    preconditions(ctx, args) {
      const missing: Missing[] = []
      const from = smeltInputFor(args.item, heldBy(ctx))
      if (from === undefined) return [{ need: args.item }]
      const short = args.count - ctx.countItem(from)
      if (short > 0) missing.push({ need: from, count: short })
      const fuel = Math.ceil(args.count / FUEL_EFFICIENCY)
      const fuelShort = fuel - ctx.countItem(FUEL_ITEM) - ctx.countItem(ALT_FUEL_ITEM)
      if (fuelShort > 0) missing.push({ need: FUEL_ITEM, count: fuelShort })
      return missing
    },
    estimate: (_ctx, args) => ({ seconds: smeltSeconds(args.count) }),
    async run(ctx, args, signal) {
      const started = Date.now()
      const from = smeltInputFor(args.item, heldBy(ctx))
      if (from === undefined)
        return failed('INTERNAL', `no furnace recipe for ${args.item}`, Date.now() - started)
      if (signal.aborted)
        return failed('CANCELLED', `cancelled before smelting ${args.item}`, Date.now() - started)
      const smelted = await ctx.smelt(args.item, from, args.count)
      if (smelted < args.count)
        return failed('NO_MATERIAL', `smelted ${smelted}/${args.count} ${args.item}`, Date.now() - started)
      return succeeded({ smelted: args.count }, Date.now() - started)
    },
  }
}
