// Combat skills: fight (melee) and shoot (bow) against the mobs found at a place.
import { z } from 'zod'
import { gearScore } from '../gear.js'
import { defineSimSkill, done, refuse, stop, type SimCtx } from '../kit.js'
import { adjustItem, gain, take, type Inventory } from '../state.js'
import { hasFeature, needItems, viewOf } from './view.js'

const MOBS = ['zombie', 'skeleton', 'spider', 'creeper'] as const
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

const MobArgs = z.object({ mob: z.enum(MOBS) })

export const fight = defineSimSkill({
  name: 'fight',
  description: 'Fight one mob (zombie, skeleton, spider, creeper) in melee and collect its drops',
  args: MobArgs,
  failsWith: 'DANGER',
  failDetail: 'the mob won the fight',
  preconditions: () => [],
  plan(ctx, args) {
    const view = viewOf(ctx)
    if (!hasFeature(view.place, args.mob))
      return refuse('TARGET_GONE', `no ${args.mob} at ${view.place.name}`)
    const timing = ctx.sim.timing('fight')
    return {
      seconds: timing.seconds,
      successRate: winRate(timing.successRate, view.me.inventory),
      failDamage: MOB_INFO[args.mob]?.damage ?? 0,
      commit(state) {
        const loot = rollLoot(ctx, args.mob)
        return done(gain(state, ctx.agent, loot), loot)
      },
    }
  },
})

export const shoot = defineSimSkill({
  name: 'shoot',
  description: 'Shoot a mob with a bow (uses two arrows) and collect its drops',
  args: z.object({ target: z.enum(MOBS) }),
  failsWith: 'DANGER',
  failDetail: 'the arrows missed and the mob got close',
  preconditions: (ctx) => {
    const view = viewOf(ctx)
    return [...needItems(view, 'bow'), ...needItems(view, 'arrow', ARROWS_PER_SHOT)]
  },
  plan(ctx, args) {
    const view = viewOf(ctx)
    if (!hasFeature(view.place, args.target)) {
      return refuse('TARGET_GONE', `no ${args.target} at ${view.place.name}`)
    }
    return {
      seconds: ctx.sim.timing('shoot').seconds,
      failDamage: MOB_INFO[args.target]?.damage ?? 0,
      commit(state) {
        const spent = take(state, ctx.agent, { arrow: ARROWS_PER_SHOT })
        if (!spent) return stop('NO_MATERIAL', 'out of arrows')
        const loot = rollLoot(ctx, args.target)
        return done(gain(spent, ctx.agent, loot), loot)
      },
    }
  },
})
