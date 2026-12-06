// Combat skills: fight (melee) and shoot (bow) against the mobs found at a place. Names and arguments
// follow the real skills: `fight` on s6-melee-combat, `shoot` on s7-ranged-combat.
import { z } from 'zod'
import { mobKindOf } from '../entities.js'
import { gearScore } from '../gear.js'
import { defineSimSkill, done, refuse, stop, type SimCtx } from '../kit.js'
import type { Place } from '../places.js'
import { PositionSchema, isWithinPlace } from '../positions.js'
import { adjustItem, gain, take, type Inventory } from '../state.js'
import { hasFeature, needItems, viewOf } from './view.js'

const MELEE_MOBS: readonly string[] = ['zombie', 'skeleton', 'spider', 'creeper']
const BASE_GEAR_FACTOR = 0.75
const GEAR_FACTOR_PER_POINT = 0.07
const MIN_WIN_RATE = 0.1
const MAX_WIN_RATE = 0.98
const ARROWS_PER_SHOT = 2

interface MobInfo {
  /** Health lost when the fight goes wrong. */
  readonly damage: number
  readonly loot: readonly (readonly [item: string, min: number, max: number])[]
}

const MOB_INFO: Readonly<Record<string, MobInfo>> = {
  zombie: { damage: 6, loot: [['rotten_flesh', 1, 1]] },
  skeleton: {
    damage: 5,
    loot: [
      ['bone', 1, 1],
      ['arrow', 0, 2],
    ],
  },
  spider: { damage: 5, loot: [['string', 0, 2]] },
  creeper: { damage: 10, loot: [['gunpowder', 1, 1]] },
}

function rollLoot(ctx: SimCtx, mob: string): Inventory {
  const info = MOB_INFO[mob]
  return (info?.loot ?? []).reduce<Inventory>(
    (loot, [item, min, max]) => adjustItem(loot, item, ctx.sim.rng.int(min, max)),
    {},
  )
}

/** Better swords and armour make a win likelier. */
function winRate(base: number, inventory: Inventory): number {
  const factor = BASE_GEAR_FACTOR + GEAR_FACTOR_PER_POINT * gearScore(inventory)
  return Math.min(MAX_WIN_RATE, Math.max(MIN_WIN_RATE, base * factor))
}

const FightArgs = z.object({ id: z.number().int().nonnegative() })
const ShootArgs = z.union([
  z.strictObject({ entityId: z.number().int().nonnegative() }),
  z.strictObject({ position: PositionSchema }),
])

/**
 * The mob an entity id stands for, when it is a melee mob at the agent's place. SimBody has mob
 * kinds, not individual mobs: the ids come from `look().entities` (see `entities.ts`).
 */
function mobHere(place: Place, id: number): string | null {
  const kind = mobKindOf(id)
  return kind !== null && MELEE_MOBS.includes(kind) && hasFeature(place, kind) ? kind : null
}

export const fight = defineSimSkill({
  name: 'fight',
  description: 'Approach and attack a visible entity with the equipped sword',
  args: FightArgs,
  failsWith: 'DANGER',
  failDetail: 'the mob won the fight',
  preconditions: () => [],
  plan(ctx, args) {
    const view = viewOf(ctx)
    const mob = mobHere(view.place, args.id)
    if (!mob) return refuse('TARGET_GONE', `entity ${args.id} is out of view at ${view.place.name}`)
    const timing = ctx.sim.timing('fight')
    return {
      seconds: timing.seconds,
      successRate: winRate(timing.successRate, view.me.inventory),
      failDamage: MOB_INFO[mob]?.damage ?? 0,
      commit(state) {
        const loot = rollLoot(ctx, mob)
        return done(gain(state, ctx.agent, loot), loot)
      },
    }
  },
})

export const shoot = defineSimSkill({
  name: 'shoot',
  description: 'Release one arrow toward a position or a visible entity',
  args: ShootArgs,
  failsWith: 'DANGER',
  failDetail: 'the arrows missed and the mob got close',
  preconditions: (ctx) => {
    const view = viewOf(ctx)
    return [...needItems(view, 'bow'), ...needItems(view, 'arrow', ARROWS_PER_SHOT)]
  },
  plan(ctx, args) {
    const view = viewOf(ctx)
    // A position is a static target (an armour stand, a block): the arrows are spent, nothing drops.
    const mob = 'entityId' in args ? mobHere(view.place, args.entityId) : null
    const staticTarget = 'position' in args && isWithinPlace(view.place, args.position)
    if (!mob && !staticTarget) return refuse('TARGET_GONE', `the target is out of view at ${view.place.name}`)
    return {
      seconds: ctx.sim.timing('shoot').seconds,
      failDamage: mob ? (MOB_INFO[mob]?.damage ?? 0) : 0,
      commit(state) {
        const spent = take(state, ctx.agent, { arrow: ARROWS_PER_SHOT })
        if (!spent) return stop('NO_MATERIAL', 'out of arrows')
        const loot = mob ? rollLoot(ctx, mob) : {}
        return done(gain(spent, ctx.agent, loot), loot)
      },
    }
  },
})
