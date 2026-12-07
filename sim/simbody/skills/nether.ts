// Nether skills: portal building and casting, finding the fortress, blazes, bartering, endermen.
import { z } from 'zod'
import {
  BARTER_ADULT_SHARE,
  BARTER_OBSIDIAN_WEIGHT,
  BARTER_PEARLS_MAX,
  BARTER_PEARLS_MIN,
  BARTER_PEARL_WEIGHT,
  BARTER_TOTAL_WEIGHT,
  BLAZE_ROD_CHANCE,
  ENDERMAN_PEARL_CHANCE,
  PORTAL_OBSIDIAN,
} from '../constants.js'
import { mobKindOf } from '../entities.js'
import { toolMissing } from '../gear.js'
import { defineSimSkill, done, refuse, stop, type Planned, type SimCtx } from '../kit.js'
import type { Rng } from '../rng.js'
import { adjustItem, gain, receive, take, withFlags, type Inventory, type SimState } from '../state.js'
import { explorePlan } from './movement.js'
import { hasFeature, needAll, viewOf } from './view.js'

const COUNT = z.number().int().min(1).max(256)
const BLAZE_DAMAGE = 5
const ENDERMAN_DAMAGE = 6
const ANY_SWORD = 'wooden_sword'
const NO_ARGS = z.strictObject({})

/** Lights the portal at the portal site by spending `cost`; `returned` goes back to the inventory. */
function lightPortal(
  ctx: SimCtx,
  skill: string,
  cost: Inventory,
  returned: Inventory,
): Planned<{ lit: true }> {
  const view = viewOf(ctx)
  if (!hasFeature(view.place, 'portal_site'))
    return refuse('TARGET_GONE', `${view.place.name} is no portal site`)
  if (view.state.flags.portalLit) return refuse('TARGET_GONE', 'the portal is already lit')
  return {
    seconds: ctx.sim.timing(skill).seconds,
    commit(state) {
      const spent = take(state, ctx.agent, cost)
      if (!spent) return stop('NO_MATERIAL', 'ran out of materials')
      return done(withFlags(receive(spent, ctx.agent, returned), { portalLit: true }), { lit: true as const })
    },
  }
}

export const buildPortalObsidian = defineSimSkill({
  name: 'build_portal_obsidian',
  description: 'Build and light a Nether portal from 10 obsidian at the portal site',
  args: NO_ARGS,
  failsWith: 'INTERNAL',
  failDetail: 'the frame was placed wrongly',
  preconditions: (ctx) => needAll(viewOf(ctx), { obsidian: PORTAL_OBSIDIAN, flint_and_steel: 1 }),
  plan: (ctx) => lightPortal(ctx, 'build_portal_obsidian', { obsidian: PORTAL_OBSIDIAN }, {}),
})

export const castPortalBucket = defineSimSkill({
  name: 'cast_portal_bucket',
  description: 'Cast a Nether portal with a water and a lava bucket (no diamonds needed) and light it',
  args: NO_ARGS,
  failsWith: 'DANGER',
  failDetail: 'the lava spread and the cast was lost',
  preconditions: (ctx) => needAll(viewOf(ctx), { water_bucket: 1, lava_bucket: 1, flint_and_steel: 1 }),
  plan: (ctx) => lightPortal(ctx, 'cast_portal_bucket', { water_bucket: 1, lava_bucket: 1 }, { bucket: 2 }),
})

export const findFortress = defineSimSkill({
  name: 'find_fortress',
  description: 'Look for visible signs of a Nether fortress near you.',
  // The real skill (s10-piglin-barter) takes an optional search direction; SimBody has no compass.
  args: z.strictObject({ direction: z.enum(['north', 'south']).optional() }),
  failsWith: 'TARGET_GONE',
  failDetail: 'no fortress found in this part of the Nether',
  preconditions: () => [],
  plan(ctx) {
    if (viewOf(ctx).place.dimension !== 'the_nether') return refuse('NO_PATH', 'fortresses are in the Nether')
    return explorePlan(ctx, 'fortress', 'find_fortress')
  },
})

function countHits(rng: Rng, tries: number, chance: number): number {
  return Array.from({ length: tries }, () => rng.chance(chance)).filter(Boolean).length
}

function mobHunt(ctx: SimCtx, args: { count: number }, spec: HuntSpec): Planned<{ killed: number }> {
  const view = viewOf(ctx)
  if (!hasFeature(view.place, spec.mob)) return refuse('TARGET_GONE', `no ${spec.mob} at ${view.place.name}`)
  return {
    seconds: args.count * ctx.sim.timing(spec.skill).seconds,
    failDamage: spec.damage,
    commit(state) {
      const drops = countHits(ctx.sim.rng, args.count, spec.dropChance)
      return done(gain(state, ctx.agent, { [spec.drop]: drops }), { killed: args.count, [spec.drop]: drops })
    },
  }
}

interface HuntSpec {
  readonly skill: string
  readonly mob: string
  readonly drop: string
  readonly dropChance: number
  readonly damage: number
}

const ENDERMAN: HuntSpec = {
  skill: 'kill_enderman',
  mob: 'enderman',
  drop: 'ender_pearl',
  dropChance: ENDERMAN_PEARL_CHANCE,
  damage: ENDERMAN_DAMAGE,
}

export const killBlaze = defineSimSkill({
  name: 'kill_blaze',
  description: 'Fight the selected blaze; a kill drops a blaze rod about half the time',
  args: z.strictObject({ blazeId: z.number().int().nonnegative() }),
  failsWith: 'DANGER',
  failDetail: 'the blaze overwhelmed the agent',
  preconditions: (ctx) => toolMissing(viewOf(ctx).me.inventory, ANY_SWORD),
  plan(ctx, { blazeId }) {
    const { place } = viewOf(ctx)
    if (mobKindOf(blazeId) !== 'blaze' || !hasFeature(place, 'blaze')) {
      return refuse('TARGET_GONE', `no blaze ${blazeId} at ${place.name}`)
    }
    return {
      seconds: ctx.sim.timing('kill_blaze').seconds,
      failDamage: BLAZE_DAMAGE,
      commit(state) {
        const rods = Number(ctx.sim.rng.chance(BLAZE_ROD_CHANCE))
        return done(gain(state, ctx.agent, { blaze_rod: rods }), { blazeId, killed: 1, blaze_rod: rods })
      },
    }
  },
})

export const killEnderman = defineSimSkill({
  name: 'kill_enderman',
  description: 'Kill count endermen; each drops an ender pearl about half the time',
  args: z.strictObject({ count: COUNT }),
  failsWith: 'DANGER',
  failDetail: 'the enderman teleported and struck back',
  preconditions: (ctx) => toolMissing(viewOf(ctx).me.inventory, ANY_SWORD),
  plan: (ctx, args) => mobHunt(ctx, args, ENDERMAN),
})

/** Loot of `ingots` gold ingots dropped near piglins: pearls and obsidian by the 1.21.4 weights. */
function barterLoot(rng: Rng, ingots: number): Inventory {
  let loot: Inventory = {}
  for (let i = 0; i < ingots; i++) {
    if (!rng.chance(BARTER_ADULT_SHARE)) continue
    const roll = rng.int(1, BARTER_TOTAL_WEIGHT)
    if (roll <= BARTER_PEARL_WEIGHT) {
      loot = adjustItem(loot, 'ender_pearl', rng.int(BARTER_PEARLS_MIN, BARTER_PEARLS_MAX))
    } else if (roll <= BARTER_PEARL_WEIGHT + BARTER_OBSIDIAN_WEIGHT) {
      loot = adjustItem(loot, 'obsidian', 1)
    }
  }
  return loot
}

function barterCommit(ctx: SimCtx, gold: number) {
  return (state: SimState) => {
    const spent = take(state, ctx.agent, { gold_ingot: gold })
    if (!spent) return stop('NO_MATERIAL', 'not enough gold ingots')
    const loot = barterLoot(ctx.sim.rng, gold)
    return done(gain(spent, ctx.agent, loot), loot)
  }
}

/** One call offers one gold ingot to one piglin, like the real skill (s10-piglin-barter). */
export const barter = defineSimSkill({
  name: 'barter',
  description: 'Offer a gold ingot to a nearby adult piglin and collect returned items.',
  args: z.object({ piglinId: z.number().int().positive() }),
  failsWith: 'DANGER',
  failDetail: 'the piglins turned hostile',
  preconditions: (ctx) => needAll(viewOf(ctx), { golden_helmet: 1, gold_ingot: 1 }),
  plan(ctx, args) {
    const view = viewOf(ctx)
    // SimBody has a kind of piglin, not single piglins: the id is the one `look().entities` lists.
    if (mobKindOf(args.piglinId) !== 'piglin' || !hasFeature(view.place, 'piglin')) {
      return refuse('TARGET_GONE', `no piglin ${args.piglinId} at ${view.place.name}`)
    }
    return { seconds: ctx.sim.timing('barter').seconds, commit: barterCommit(ctx, 1) }
  },
})
