// The craft and smelt skills (S4): temporary execution layer over a small CraftingContext, to be
// reconciled with the real skill wiring when lane 3's S1 lands. The planner decides the steps; the
// body only counts, crafts and smelts — the skill never gathers raw materials itself.
import { z } from 'zod'
import { failed, succeeded, type SkillSpec, type Missing } from '../../../contracts/index.js'
import { FUELS, SMELTING, type Facts } from '../../../knowledge/index.js'
import { planCraft } from './planner.js'

/**
 * What the executor provides. TEMPORARY shape until S1's shared skill context exists: an in-memory
 * mock satisfies it, and the real body can adapt to it with thin wrappers.
 */
export interface CraftingContext {
  /** How many of the named item the agent holds. */
  countItem(name: string): number
  /** True when a crafting table stands within reach. */
  hasTableNearby(): boolean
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

const stepSeconds = 4

function rawShortfalls(
  ctx: CraftingContext,
  raw: readonly { readonly item: string; readonly count: number }[],
): Missing[] {
  const missing: Missing[] = []
  for (const need of raw) {
    const shortfall = need.count - ctx.countItem(need.item)
    if (shortfall > 0) missing.push({ need: need.item, count: shortfall })
  }
  return missing
}

/** Crafts any item from raw materials: intermediates, furnace work and the table step included. */
export function createCraftSkill(facts: Facts): SkillSpec<CraftingContext, CraftArgs, CraftOut> {
  return {
    name: 'craft',
    description: 'Craft count of item from raw materials, making intermediate items and smelting as needed',
    args: CraftArgsSchema,
    preconditions(ctx, args) {
      const plan = planCraft(facts, args.item, args.count)
      if (!plan.ok) return [{ need: args.item }]
      const missing = rawShortfalls(ctx, plan.raw)
      if (plan.steps.some((s) => s.kind === 'craft' && s.atTable) && !ctx.hasTableNearby())
        missing.push({ need: 'crafting_table' })
      return missing
    },
    estimate: (ctx, args) => {
      const plan = planCraft(facts, args.item, args.count)
      return { seconds: (plan.ok ? plan.steps.length : 1) * stepSeconds }
    },
    async run(ctx, args, signal) {
      const started = Date.now()
      const took = () => Date.now() - started
      const plan = planCraft(facts, args.item, args.count)
      if (!plan.ok) return failed('INTERNAL', plan.message, took())
      const missing = rawShortfalls(ctx, plan.raw)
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
const FUEL_EFFICIENCY = FUELS[FUEL_ITEM] ?? 8

interface SmeltOut {
  readonly smelted: number
}

/** Smelts count of an item in a furnace from its listed input, using coal as fuel. */
export function createSmeltSkill(): SkillSpec<CraftingContext, CraftArgs, SmeltOut> {
  const inputOf = (item: string): string | undefined => SMELTING[item]?.[0]
  return {
    name: 'smelt',
    description: 'Smelt count of item in a furnace from its raw input, burning coal as fuel',
    args: CraftArgsSchema,
    preconditions(ctx, args) {
      const missing: Missing[] = []
      const from = inputOf(args.item)
      if (from === undefined) return [{ need: args.item }]
      const short = args.count - ctx.countItem(from)
      if (short > 0) missing.push({ need: from, count: short })
      const fuel = Math.ceil(args.count / FUEL_EFFICIENCY)
      const fuelShort = fuel - ctx.countItem(FUEL_ITEM)
      if (fuelShort > 0) missing.push({ need: FUEL_ITEM, count: fuelShort })
      return missing
    },
    estimate: () => ({ seconds: Math.max(stepSeconds, Math.ceil(stepSeconds / FUEL_EFFICIENCY) * 10) }),
    async run(ctx, args, signal) {
      const started = Date.now()
      const from = inputOf(args.item)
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
