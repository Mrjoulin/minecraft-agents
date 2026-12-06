// Resource skills: collect_logs, mine_block, branch_mine, hunt, shear, farm_crops, fill_bucket.
// What can be gathered is decided by the features of the place the agent stands in.
import { z } from 'zod'
import type { Facts } from '../../../src/knowledge/index.js'
import { GRAVEL_FLINT_CHANCE } from '../constants.js'
import { toolMissing, toolSpeedFactor } from '../gear.js'
import { defineSimSkill, done, refuse, stop, type Planned, type SimCtx } from '../kit.js'
import { PositionSchema } from '../positions.js'
import type { Rng } from '../rng.js'
import { adjustItem, gain, take, type Inventory } from '../state.js'
import { hasFeature, needItems, viewOf } from './view.js'

const COUNT = z.number().int().min(1).max(256)
const FILL_LAVA_DAMAGE = 4
const DIG_LAVA_DAMAGE = 5
const WHEAT_MIN = 4
const WHEAT_MAX = 8
const WOOL_PER_SHEEP_MIN = 1
const WOOL_PER_SHEEP_MAX = 3
const NATURAL_LOG = 'oak_log'

/** Drops of one block with their chance per block mined (the chances of a block sum to 1). */
const BLOCK_DROPS: Readonly<Record<string, readonly (readonly [item: string, chance: number])[]>> = {
  stone: [['cobblestone', 1]],
  cobblestone: [['cobblestone', 1]],
  coal_ore: [['coal', 1]],
  iron_ore: [['raw_iron', 1]],
  gold_ore: [['raw_gold', 1]],
  diamond_ore: [['diamond', 1]],
  obsidian: [['obsidian', 1]],
  sand: [['sand', 1]],
  netherrack: [['netherrack', 1]],
  gravel: [
    ['flint', GRAVEL_FLINT_CHANCE],
    ['gravel', 1 - GRAVEL_FLINT_CHANCE],
  ],
}

type OreInfo = Pick<DigJob, 'block' | 'effort' | 'safety'>

const ORES: Readonly<Record<string, OreInfo>> = {
  coal: { block: 'coal_ore', effort: 0.4, safety: 1 },
  iron: { block: 'iron_ore', effort: 1, safety: 0.97 },
  gold: { block: 'gold_ore', effort: 1.3, safety: 0.93 },
  diamond: { block: 'diamond_ore', effort: 2.4, safety: 0.9 },
}
const ORE_NAMES = ['coal', 'iron', 'gold', 'diamond'] as const

interface AnimalDrop {
  readonly item: string
  readonly min: number
  readonly max: number
}

const ANIMAL_DROPS: Readonly<Record<string, readonly AnimalDrop[]>> = {
  cow: [{ item: 'beef', min: 1, max: 3 }],
  pig: [{ item: 'porkchop', min: 1, max: 3 }],
  sheep: [
    { item: 'mutton', min: 1, max: 2 },
    { item: 'white_wool', min: 1, max: 1 },
  ],
  chicken: [
    { item: 'chicken', min: 1, max: 1 },
    { item: 'feather', min: 0, max: 2 },
  ],
}

function rollBlockDrops(rng: Rng, block: string, n: number): Inventory {
  const rules = BLOCK_DROPS[block] ?? []
  let drops: Inventory = {}
  for (let i = 0; i < n; i++) {
    const roll = rng.next()
    let cumulative = 0
    const hit = rules.find(([, chance]) => (cumulative += chance) > roll)
    if (hit) drops = adjustItem(drops, hit[0], 1)
  }
  return drops
}

/** Weakest tool that digs `block`, from the recipe data (K1); null when bare hands work. */
function requiredTool(facts: Facts, block: string): string | null {
  const item = BLOCK_DROPS[block]?.[0]?.[0]
  const source = item ? facts.sources(item)?.find((s) => s.how === 'mine' && s.block === block) : undefined
  return source?.how === 'mine' ? source.tool : null
}

interface DigJob {
  readonly skill: string
  readonly block: string
  readonly count: number
  /** Multiplies the time per block (a diamond takes longer than coal). */
  readonly effort: number
  /** Multiplies the success rate: lava and cave-ins are likelier deeper down. */
  readonly safety: number
}

/** Shared plan of every skill that digs `n` blocks of one kind where the agent stands. */
function digPlan(ctx: SimCtx, job: DigJob): Planned<Inventory> {
  const view = viewOf(ctx)
  if (!hasFeature(view.place, job.block))
    return refuse('TARGET_GONE', `no ${job.block} at ${view.place.name}`)
  const timing = ctx.sim.timing(job.skill)
  return {
    seconds: job.count * timing.seconds * job.effort * toolSpeedFactor(view.me.inventory, 'pickaxe'),
    successRate: timing.successRate * job.safety,
    failDamage: job.safety < 1 ? DIG_LAVA_DAMAGE : 0,
    commit(state) {
      const drops = rollBlockDrops(ctx.sim.rng, job.block, job.count)
      return done(gain(state, ctx.agent, drops), drops)
    },
  }
}

export const collectLogs = defineSimSkill({
  name: 'collect_logs',
  description: 'Gather up to a specified number of logs',
  // The shape of the real skill. SimBody has no anchor and no stop callback: `options` is accepted and ignored.
  args: z.object({
    count: z.number().int().min(1).max(256),
    options: z
      .object({
        anchor: PositionSchema.nullish(),
        shouldStop: z.custom<() => boolean>((v) => typeof v === 'function').optional(),
      })
      .optional(),
  }),
  failsWith: 'TARGET_GONE',
  failDetail: 'the trees ran out or could not be reached',
  preconditions: () => [],
  plan(ctx, args) {
    const view = viewOf(ctx)
    if (!hasFeature(view.place, 'logs')) return refuse('TARGET_GONE', `no trees at ${view.place.name}`)
    return {
      seconds:
        args.count * ctx.sim.timing('collect_logs').seconds * toolSpeedFactor(view.me.inventory, 'axe'),
      commit: (state) => done(gain(state, ctx.agent, { [NATURAL_LOG]: args.count }), { logs: args.count }),
    }
  },
})

export const mineBlock = defineSimSkill({
  name: 'mine_block',
  description: 'Mine count blocks of one type at this place; needs the right pickaxe tier',
  args: z.strictObject({ block: z.string().min(1), count: COUNT }),
  failsWith: 'TARGET_GONE',
  failDetail: 'the blocks could not be reached',
  preconditions: (ctx, args) =>
    toolMissing(viewOf(ctx).me.inventory, requiredTool(ctx.sim.facts, args.block)),
  plan: (ctx, args) =>
    digPlan(ctx, { skill: 'mine_block', block: args.block, count: args.count, effort: 1, safety: 1 }),
})

export const branchMine = defineSimSkill({
  name: 'branch_mine',
  description: 'Tunnel for an ore and bring back count pieces; ore is coal, iron, gold or diamond',
  args: z.strictObject({ ore: z.enum(ORE_NAMES), count: COUNT, y: z.number().int().optional() }),
  failsWith: 'DANGER',
  failDetail: 'lava or a cave-in stopped the tunnel',
  preconditions: (ctx, args) =>
    toolMissing(viewOf(ctx).me.inventory, requiredTool(ctx.sim.facts, ORES[args.ore]?.block ?? '')),
  plan(ctx, args) {
    const info = ORES[args.ore]
    if (!info) return refuse('TARGET_GONE', `unknown ore ${args.ore}`)
    return digPlan(ctx, {
      skill: 'branch_mine',
      block: info.block,
      count: args.count,
      effort: info.effort,
      safety: info.safety,
    })
  },
})

export const hunt = defineSimSkill({
  name: 'hunt',
  description: 'Kill count animals of one kind (cow, pig, sheep, chicken) and collect the drops',
  args: z.strictObject({ animal: z.enum(['cow', 'pig', 'sheep', 'chicken']), count: COUNT }),
  failsWith: 'TARGET_GONE',
  failDetail: 'the animals ran away',
  preconditions: () => [],
  plan(ctx, args) {
    const view = viewOf(ctx)
    const drops = ANIMAL_DROPS[args.animal] ?? []
    if (!hasFeature(view.place, args.animal))
      return refuse('TARGET_GONE', `no ${args.animal} at ${view.place.name}`)
    return {
      seconds: args.count * ctx.sim.timing('hunt').seconds,
      commit(state) {
        const loot = rollAnimalLoot(ctx.sim.rng, drops, args.count)
        return done(gain(state, ctx.agent, loot), loot)
      },
    }
  },
})

function rollAnimalLoot(rng: Rng, drops: readonly AnimalDrop[], animals: number): Inventory {
  let loot: Inventory = {}
  for (let i = 0; i < animals; i++) {
    for (const d of drops) loot = adjustItem(loot, d.item, rng.int(d.min, d.max))
  }
  return loot
}

export const shear = defineSimSkill({
  name: 'shear',
  description: 'Shear count sheep for wool without killing them',
  args: z.strictObject({ count: COUNT }),
  failsWith: 'TARGET_GONE',
  failDetail: 'the sheep ran off',
  preconditions: (ctx) => needItems(viewOf(ctx), 'shears'),
  plan(ctx, args) {
    const view = viewOf(ctx)
    if (!hasFeature(view.place, 'sheep')) return refuse('TARGET_GONE', `no sheep at ${view.place.name}`)
    return {
      seconds: args.count * ctx.sim.timing('shear').seconds,
      commit(state) {
        const wool = Array.from({ length: args.count }, () =>
          ctx.sim.rng.int(WOOL_PER_SHEEP_MIN, WOOL_PER_SHEEP_MAX),
        ).reduce((a, b) => a + b, 0)
        return done(gain(state, ctx.agent, { white_wool: wool }), { wool })
      },
    }
  },
})

export const farmCrops = defineSimSkill({
  name: 'farm_crops',
  description: 'Plant, wait for and harvest wheat on farmland',
  args: z.strictObject({}),
  failsWith: 'TARGET_GONE',
  failDetail: 'the crops did not grow',
  preconditions: () => [],
  plan(ctx) {
    const view = viewOf(ctx)
    if (!hasFeature(view.place, 'farmland')) return refuse('TARGET_GONE', `no farmland at ${view.place.name}`)
    return {
      seconds: ctx.sim.timing('farm_crops').seconds,
      commit(state) {
        const wheat = ctx.sim.rng.int(WHEAT_MIN, WHEAT_MAX)
        return done(gain(state, ctx.agent, { wheat }), { wheat })
      },
    }
  },
})

export const fillBucket = defineSimSkill({
  name: 'fill_bucket',
  description: 'Fill an empty bucket from a water or lava source at this place',
  args: z.strictObject({ liquid: z.enum(['water', 'lava']) }),
  failsWith: 'DANGER',
  failDetail: 'the liquid splashed back',
  preconditions: (ctx) => needItems(viewOf(ctx), 'bucket'),
  plan(ctx, args) {
    const view = viewOf(ctx)
    if (!hasFeature(view.place, args.liquid))
      return refuse('TARGET_GONE', `no ${args.liquid} at ${view.place.name}`)
    return {
      seconds: ctx.sim.timing('fill_bucket').seconds,
      failDamage: args.liquid === 'lava' ? FILL_LAVA_DAMAGE : 0,
      commit(state) {
        const spent = take(state, ctx.agent, { bucket: 1 })
        if (!spent) return stop('NO_TOOL', 'the bucket is gone')
        const filled = `${args.liquid}_bucket`
        return done(gain(spent, ctx.agent, { [filled]: 1 }), { filled })
      },
    }
  },
})
