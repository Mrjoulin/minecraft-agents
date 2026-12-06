// Stronghold and End skills: throw_eye, triangulate, open_end_portal, destroy_crystal, fight_dragon.
import { z } from 'zod'
import type { Missing } from '../../../src/contracts/index.js'
import {
  ARMOUR_REDUCTION_PER_PIECE,
  ARROWS_PER_CRYSTAL_MAX,
  ARROWS_PER_CRYSTAL_MIN,
  BEDS_PER_PERCH,
  BED_BACKLASH_CHANCE,
  BED_BACKLASH_DAMAGE,
  BED_DAMAGE_MAX,
  BED_DAMAGE_MIN,
  BED_HEAD_HIT_CHANCE,
  CRYSTALS_CAGED,
  DRAGON_ATTACK_DAMAGE_MAX,
  DRAGON_ATTACK_DAMAGE_MIN,
  EYE_BREAK_CHANCE,
  FRAMES_TOTAL,
  MELEE_DAMAGE_PER_PERCH_MAX,
  MELEE_DAMAGE_PER_PERCH_MIN,
  PILLAR_BLOCKS,
  TRIANGULATION_MIN_BASELINE_BLOCKS,
} from '../constants.js'
import { armourPieces, bestTier } from '../gear.js'
import { defineSimSkill, done, refuse, stop, type Commit } from '../kit.js'
import { distanceBlocks } from '../places.js'
import type { Rng } from '../rng.js'
import {
  adjustItem,
  countOf,
  discover,
  hurt,
  agentOf,
  patchAgent,
  take,
  withFlags,
  type Inventory,
  type SimState,
} from '../state.js'
import { hasFeature, needItems, viewOf } from './view.js'

const NO_ARGS = z.object({})
const STRONGHOLD = 'stronghold'
const EYE = 'ender_eye'
const SHORT_PERCH_DAMAGE_LIMIT = 50
const CRYSTAL_SPLASH_DAMAGE = 4
const DRAGON_ATTACK_FAIL_DAMAGE = 6

// ---- finding the stronghold --------------------------------------------------------------------

export const throwEye = defineSimSkill({
  name: 'throw_eye',
  description: 'Throw an eye of ender and note which way it flies; it breaks one time in five',
  args: NO_ARGS,
  failsWith: 'INTERNAL',
  failDetail: 'the eye could not be followed',
  preconditions: (ctx) => needItems(viewOf(ctx), EYE),
  plan(ctx) {
    const view = viewOf(ctx)
    if (view.place.dimension !== 'overworld')
      return refuse('NO_PATH', 'eyes only point to a stronghold from the Overworld')
    return {
      seconds: ctx.sim.timing('throw_eye').seconds,
      commit(state) {
        const broke = ctx.sim.rng.chance(EYE_BREAK_CHANCE)
        const spent = broke ? take(state, ctx.agent, { [EYE]: 1 }) : state
        if (!spent) return stop('NO_MATERIAL', 'no eye left')
        const throws = [...spent.flags.eyeThrows, view.place.name]
        return done(withFlags(spent, { eyeThrows: throws }), {
          broke,
          throws: throws.length,
          from: view.place.name,
        })
      },
    }
  },
})

/** True when two throws were made from places far enough apart for the lines to cross at a sharp angle. */
function hasBaseline(state: SimState): boolean {
  const spots = state.flags.eyeThrows.flatMap((name) => state.places[name] ?? [])
  return spots.some((a) => spots.some((b) => distanceBlocks(a, b) >= TRIANGULATION_MIN_BASELINE_BLOCKS))
}

export const triangulate = defineSimSkill({
  name: 'triangulate',
  description: 'Work out where the stronghold is from eye throws made at least 200 blocks apart',
  args: NO_ARGS,
  failsWith: 'INTERNAL',
  failDetail: 'the two lines did not cross cleanly',
  preconditions(ctx): readonly Missing[] {
    return hasBaseline(ctx.sim.state()) ? [] : [{ need: 'eye_throws_200_blocks_apart' }]
  },
  plan(ctx) {
    if (ctx.sim.state().flags.strongholdKnown) return refuse('TARGET_GONE', 'the stronghold is already known')
    return {
      seconds: ctx.sim.timing('triangulate').seconds,
      commit: (state) =>
        done(withFlags(discover(state, STRONGHOLD), { strongholdKnown: true }), { found: STRONGHOLD }),
    }
  },
})

// ---- opening the portal ------------------------------------------------------------------------

function fillFrames(state: SimState, agent: string): Commit<{ filled: number; empty: number }> {
  const { flags } = state
  const already = flags.portalRoomFound ? flags.framesFilled : flags.framesPrefilled
  const eyes = Math.min(countOf(agentOf(state, agent).inventory, EYE), FRAMES_TOTAL - already)
  const spent = eyes > 0 ? take(state, agent, { [EYE]: eyes }) : state
  if (!spent) return stop('NO_MATERIAL', 'the eyes are gone')
  const filled = already + eyes
  const next = withFlags(spent, { portalRoomFound: true, framesFilled: filled })
  const empty = FRAMES_TOTAL - filled
  const out = { filled, empty }
  return empty === 0 ? done(next, out) : stop('NO_MATERIAL', `${empty} frames are still empty`, next)
}

export const openEndPortal = defineSimSkill({
  name: 'open_end_portal',
  description: 'Find the portal room in the stronghold and put eyes of ender into the empty frames',
  args: NO_ARGS,
  failsWith: 'TARGET_GONE',
  failDetail: 'the portal room was not found',
  preconditions: (ctx) => needItems(viewOf(ctx), EYE),
  plan(ctx) {
    const view = viewOf(ctx)
    if (!hasFeature(view.place, 'end_portal_frames'))
      return refuse('TARGET_GONE', `no portal room at ${view.place.name}`)
    if (view.state.flags.framesFilled >= FRAMES_TOTAL)
      return refuse('TARGET_GONE', 'the portal is already open')
    const share = view.state.flags.portalRoomFound ? 0.25 : 1
    return {
      seconds: ctx.sim.timing('open_end_portal').seconds * share,
      commit: (state) => fillFrames(state, ctx.agent),
    }
  },
})

// ---- the End -----------------------------------------------------------------------------------

function crystalMissing(state: SimState, agent: string): readonly Missing[] {
  if (state.flags.crystalsLeft === 0) return []
  const inventory = agentOf(state, agent).inventory
  const open = state.flags.crystalsLeft > CRYSTALS_CAGED
  const need: Inventory = open ? { bow: 1, arrow: ARROWS_PER_CRYSTAL_MIN } : { cobblestone: PILLAR_BLOCKS }
  return Object.entries(need).flatMap(([item, n]) =>
    countOf(inventory, item) >= n ? [] : [{ need: item, count: n }],
  )
}

/** Breaks crystals one by one: open ones with arrows, the two caged ones by pillaring up with blocks. */
function breakCrystals(
  state: SimState,
  agent: string,
  wanted: number,
  roll: (min: number, max: number) => number,
): Commit<{ destroyed: number; left: number }> {
  let current = state
  let destroyed = 0
  while (destroyed < wanted && current.flags.crystalsLeft > 0) {
    const cost: Inventory =
      current.flags.crystalsLeft > CRYSTALS_CAGED
        ? { arrow: roll(ARROWS_PER_CRYSTAL_MIN, ARROWS_PER_CRYSTAL_MAX) }
        : { cobblestone: PILLAR_BLOCKS }
    const spent = take(current, agent, cost)
    if (!spent) break
    current = withFlags(spent, { crystalsLeft: spent.flags.crystalsLeft - 1 })
    destroyed++
  }
  const out = { destroyed, left: current.flags.crystalsLeft }
  const complete = destroyed === Math.min(wanted, state.flags.crystalsLeft)
  return complete
    ? done(current, out)
    : stop('NO_MATERIAL', `broke ${destroyed} crystals, then ran out of arrows or blocks`, current)
}

export const destroyCrystal = defineSimSkill({
  name: 'destroy_crystal',
  description: 'Destroy n end crystals: shoot the open ones, pillar up to the two caged ones',
  args: z.object({ n: z.number().int().min(1).max(10) }),
  failsWith: 'DANGER',
  failDetail: 'the dragon and its fireballs forced a retreat',
  preconditions: (ctx) => crystalMissing(ctx.sim.state(), ctx.agent),
  plan(ctx, args) {
    const view = viewOf(ctx)
    if (!hasFeature(view.place, 'end_crystals'))
      return refuse('TARGET_GONE', 'there are no end crystals here')
    if (view.state.flags.crystalsLeft === 0) return refuse('TARGET_GONE', 'every crystal is destroyed')
    return {
      seconds: args.n * ctx.sim.timing('destroy_crystal').seconds,
      failDamage: CRYSTAL_SPLASH_DAMAGE,
      commit: (state) => breakCrystals(state, ctx.agent, args.n, (a, b) => ctx.sim.rng.int(a, b)),
    }
  },
})

interface Perch {
  readonly damage: number
  readonly bedsUsed: number
  readonly backlash: number
}

function bedAttack(rng: Rng, beds: number): Perch {
  let damage = 0
  let backlash = 0
  for (let i = 0; i < beds; i++) {
    if (rng.chance(BED_HEAD_HIT_CHANCE)) damage += rng.int(BED_DAMAGE_MIN, BED_DAMAGE_MAX)
    if (rng.chance(BED_BACKLASH_CHANCE)) backlash += BED_BACKLASH_DAMAGE
  }
  return { damage, bedsUsed: beds, backlash }
}

export const fightDragon = defineSimSkill({
  name: 'fight_dragon',
  description: 'Fight the Ender Dragon through one perch: bed explosions at its head, then melee',
  args: NO_ARGS,
  failsWith: 'DANGER',
  failDetail: 'the dragon knocked the agent off the island edge',
  preconditions(ctx): readonly Missing[] {
    const inventory = viewOf(ctx).me.inventory
    const armed = bestTier(inventory, 'sword') >= 0 || countOf(inventory, 'white_bed') > 0
    return armed ? [] : [{ need: 'iron_sword' }]
  },
  plan(ctx) {
    const view = viewOf(ctx)
    if (!hasFeature(view.place, 'dragon')) return refuse('TARGET_GONE', 'the dragon is not here')
    if (view.state.flags.dragonHealth <= 0) return refuse('TARGET_GONE', 'the dragon is already dead')
    return {
      seconds: ctx.sim.timing('fight_dragon').seconds,
      commit(state) {
        const me = agentOf(state, ctx.agent)
        const reduction = 1 - ARMOUR_REDUCTION_PER_PIECE * armourPieces(me.inventory)
        const bite = ctx.sim.rng.int(DRAGON_ATTACK_DAMAGE_MIN, DRAGON_ATTACK_DAMAGE_MAX) * reduction
        if (state.flags.crystalsLeft > 0) {
          const bitten = hurt(state, ctx.agent, DRAGON_ATTACK_FAIL_DAMAGE * reduction)
          return stop('DANGER', 'the end crystals heal the dragon faster than it takes damage', bitten)
        }
        const beds = Math.min(countOf(me.inventory, 'white_bed'), BEDS_PER_PERCH)
        const perch = bedAttack(ctx.sim.rng, beds)
        const melee = perch.damage < SHORT_PERCH_DAMAGE_LIMIT && bestTier(me.inventory, 'sword') >= 0
        const damage =
          perch.damage + (melee ? ctx.sim.rng.int(MELEE_DAMAGE_PER_PERCH_MIN, MELEE_DAMAGE_PER_PERCH_MAX) : 0)
        const health = Math.max(0, state.flags.dragonHealth - damage)
        const used = patchAgent(state, ctx.agent, {
          inventory: adjustItem(me.inventory, 'white_bed', -beds),
        })
        const hit = hurt(
          withFlags(used, { dragonHealth: health }),
          ctx.agent,
          bite + perch.backlash * reduction,
        )
        return done(hit, { damage, dragonHealth: health, bedsUsed: perch.bedsUsed })
      },
    }
  },
})
