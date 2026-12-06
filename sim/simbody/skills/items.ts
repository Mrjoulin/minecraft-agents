// Item skills: deposit, withdraw, give, equip_best, eat.
import { z } from 'zod'
import { FOOD_VALUES, MAX_FOOD } from '../constants.js'
import { armourPieces, bestTier } from '../gear.js'
import { defineSimSkill, done, refuse, stop } from '../kit.js'
import {
  countOf,
  patchAgent,
  receive,
  take,
  updateContainer,
  addItems,
  removeItems,
  type Inventory,
} from '../state.js'
import { hasStation, needItems, viewOf } from './view.js'

const COUNT = z.number().int().min(1).max(4096)
const ItemArgs = z.object({ item: z.string().min(1), n: COUNT })
const CHEST = 'chest'

export const deposit = defineSimSkill({
  name: 'deposit',
  description: 'Put n of an item into the chest at this place',
  args: ItemArgs,
  failsWith: 'INTERNAL',
  failDetail: 'the chest would not open',
  preconditions: (ctx, args) => needItems(viewOf(ctx), args.item, args.n),
  plan(ctx, args) {
    const view = viewOf(ctx)
    const at = view.place.name
    if (!hasStation(view.state, at, CHEST)) return refuse('TARGET_GONE', `no chest at ${at}`)
    return {
      seconds: ctx.sim.timing('deposit').seconds,
      commit(state) {
        const spent = take(state, ctx.agent, { [args.item]: args.n })
        if (!spent) return stop('NO_MATERIAL', `no ${args.item} left`)
        const stored = updateContainer(spent, at, (inv) => addItems(inv, { [args.item]: args.n }))
        return done(stored, { stored: args.n })
      },
    }
  },
})

export const withdraw = defineSimSkill({
  name: 'withdraw',
  description: 'Take n of an item out of the chest at this place',
  args: ItemArgs,
  failsWith: 'INTERNAL',
  failDetail: 'the chest would not open',
  preconditions: () => [],
  plan(ctx, args) {
    const view = viewOf(ctx)
    const at = view.place.name
    if (!hasStation(view.state, at, CHEST)) return refuse('TARGET_GONE', `no chest at ${at}`)
    return {
      seconds: ctx.sim.timing('withdraw').seconds,
      commit(state) {
        const left = removeItems(state.containers[at] ?? {}, { [args.item]: args.n })
        if (!left)
          return stop(
            'NO_MATERIAL',
            `the chest holds ${countOf(state.containers[at] ?? {}, args.item)} ${args.item}`,
          )
        const emptied = updateContainer(state, at, () => left)
        return done(receive(emptied, ctx.agent, { [args.item]: args.n }), { taken: args.n })
      },
    }
  },
})

export const give = defineSimSkill({
  name: 'give',
  description: 'Hand n of an item to an agent standing at the same place',
  args: z.object({ agent: z.string().min(1), item: z.string().min(1), n: COUNT }),
  failsWith: 'TARGET_GONE',
  failDetail: 'the receiver walked away',
  preconditions: (ctx, args) => needItems(viewOf(ctx), args.item, args.n),
  plan(ctx, args) {
    const view = viewOf(ctx)
    const receiver = view.state.agents[args.agent]
    if (!receiver || receiver.place !== view.me.place) {
      return refuse('TARGET_GONE', `${args.agent} is not here`)
    }
    return {
      seconds: ctx.sim.timing('give').seconds,
      commit(state) {
        const spent = take(state, ctx.agent, { [args.item]: args.n })
        if (!spent) return stop('NO_MATERIAL', `no ${args.item} left`)
        return done(receive(spent, args.agent, { [args.item]: args.n }), { given: args.n })
      },
    }
  },
})

const TIER_NAMES = ['wooden', 'stone', 'iron', 'diamond', 'netherite'] as const

export const equipBest = defineSimSkill({
  name: 'equip_best',
  description: 'Wield the best sword and wear the best armour you carry',
  args: z.object({}),
  failsWith: 'INTERNAL',
  failDetail: 'the inventory would not sort',
  preconditions: () => [],
  plan: (ctx) => ({
    seconds: ctx.sim.timing('equip_best').seconds,
    commit(state) {
      const inventory = state.agents[ctx.agent]?.inventory ?? {}
      const tier = bestTier(inventory, 'sword')
      const sword = tier >= 0 ? `${TIER_NAMES[tier] ?? 'wooden'}_sword` : null
      return done(state, { sword, armourPieces: armourPieces(inventory) })
    },
  }),
})

/** The held food with the best hunger value, or null. */
function bestFood(inventory: Inventory): string | null {
  const held = Object.keys(FOOD_VALUES).filter((item) => countOf(inventory, item) > 0)
  return [...held].sort((a, b) => (FOOD_VALUES[b] ?? 0) - (FOOD_VALUES[a] ?? 0))[0] ?? null
}

export const eat = defineSimSkill({
  name: 'eat',
  description: 'Eat the best food you carry',
  args: z.object({}),
  failsWith: 'INTERNAL',
  failDetail: 'could not eat',
  preconditions: (ctx) => (bestFood(viewOf(ctx).me.inventory) ? [] : [{ need: 'food' }]),
  plan: (ctx) => ({
    seconds: ctx.sim.timing('eat').seconds,
    commit(state) {
      const me = state.agents[ctx.agent]
      const food = me ? bestFood(me.inventory) : null
      const spent = food ? take(state, ctx.agent, { [food]: 1 }) : null
      if (!me || !food || !spent) return stop('NO_MATERIAL', 'nothing to eat')
      const fed = Math.min(MAX_FOOD, me.food + (FOOD_VALUES[food] ?? 0))
      return done(patchAgent(spent, ctx.agent, { food: fed }), { ate: food, food: fed })
    },
  }),
})
