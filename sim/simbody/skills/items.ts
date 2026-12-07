// Item skills: deposit, withdraw, give, equip_best, eat. Names and arguments follow the real skills
// (`src/body/skills/prototype/skills.ts` and `src/body/skills/survival/` on the lane 3 branches).
import { z } from 'zod'
import type { Missing } from '../../../src/contracts/index.js'
import { FOOD_VALUES, MAX_FOOD } from '../constants.js'
import { armourPieces, bestTier } from '../gear.js'
import {
  ItemFilterSchema,
  countMatching,
  filterLabel,
  pickMatching,
  totalOf,
  type ItemFilter,
} from '../item-filter.js'
import { defineSimSkill, done, refuse, stop } from '../kit.js'
import { PositionSchema, isWithinPlace } from '../positions.js'
import {
  addItems,
  agentOf,
  countOf,
  patchAgent,
  receive,
  removeItems,
  take,
  updateContainer,
  type Inventory,
} from '../state.js'
import { hasStation, viewOf, type View } from './view.js'

const TransferArgs = z.object({ position: PositionSchema, pattern: ItemFilterSchema, count: z.number() })
const GiveArgs = z.object({ name: z.string(), pattern: ItemFilterSchema, count: z.number() })
// The real `equip_best` and `eat` take no arguments at all.
const NO_ARGS = z.strictObject({})
const CHEST = 'chest'

/** Needs of a transfer out of the agent's own inventory: something must match the filter. */
function needMatching(view: View, filter: ItemFilter): readonly Missing[] {
  return countMatching(view.me.inventory, filter) > 0 ? [] : [{ need: filterLabel(filter) }]
}

/**
 * The real `deposit` and `withdraw` walk to the chest at `position`. SimBody does not: the chest must
 * be at the place the agent stands in, and the position must fall into that place (use `go_to` first).
 */
function chestProblem(view: View, position: z.infer<typeof PositionSchema>): string | null {
  const at = view.place.name
  if (!isWithinPlace(view.place, position)) return `no chest within reach of that position (you are at ${at})`
  return hasStation(view.state, at, CHEST) ? null : `no chest at ${at}`
}

export const deposit = defineSimSkill({
  name: 'deposit',
  description: 'Deposit up to a specified count of items in a chest',
  args: TransferArgs,
  failsWith: 'INTERNAL',
  failDetail: 'the chest would not open',
  preconditions: (ctx, args) => needMatching(viewOf(ctx), args.pattern),
  plan(ctx, args) {
    const view = viewOf(ctx)
    const at = view.place.name
    const problem = chestProblem(view, args.position)
    if (problem) return refuse('TARGET_GONE', problem)
    return {
      seconds: ctx.sim.timing('deposit').seconds,
      commit(state) {
        const moved = pickMatching(agentOf(state, ctx.agent).inventory, args.pattern, args.count)
        const spent = take(state, ctx.agent, moved)
        if (!spent || totalOf(moved) === 0) return stop('NO_MATERIAL', 'nothing matching is left to deposit')
        const stored = updateContainer(spent, at, (inv) => addItems(inv, moved))
        return done(stored, { stored: totalOf(moved) })
      },
    }
  },
})

export const withdraw = defineSimSkill({
  name: 'withdraw',
  description: 'Withdraw up to a specified count of items from a chest',
  args: TransferArgs,
  failsWith: 'INTERNAL',
  failDetail: 'the chest would not open',
  preconditions: () => [],
  plan(ctx, args) {
    const view = viewOf(ctx)
    const at = view.place.name
    const problem = chestProblem(view, args.position)
    if (problem) return refuse('TARGET_GONE', problem)
    return {
      seconds: ctx.sim.timing('withdraw').seconds,
      commit(state) {
        const held = state.containers[at] ?? {}
        const moved = pickMatching(held, args.pattern, args.count)
        const left = removeItems(held, moved)
        if (!left || totalOf(moved) === 0) {
          return stop('NO_MATERIAL', `the chest holds nothing matching ${filterLabel(args.pattern)}`)
        }
        const emptied = updateContainer(state, at, () => left)
        return done(receive(emptied, ctx.agent, moved), { taken: totalOf(moved) })
      },
    }
  },
})

export const give = defineSimSkill({
  name: 'give',
  description: 'Give up to a specified count of items to a visible player',
  args: GiveArgs,
  failsWith: 'TARGET_GONE',
  failDetail: 'the receiver walked away',
  preconditions: (ctx, args) => needMatching(viewOf(ctx), args.pattern),
  plan(ctx, args) {
    const view = viewOf(ctx)
    const receiver = view.state.agents[args.name]
    if (!receiver || receiver.place !== view.me.place) {
      return refuse('TARGET_GONE', `${args.name} is not here`)
    }
    return {
      seconds: ctx.sim.timing('give').seconds,
      commit(state) {
        const moved = pickMatching(agentOf(state, ctx.agent).inventory, args.pattern, args.count)
        const spent = take(state, ctx.agent, moved)
        if (!spent || totalOf(moved) === 0) return stop('NO_MATERIAL', 'nothing matching is left to give')
        return done(receive(spent, args.name, moved), { given: totalOf(moved) })
      },
    }
  },
})

const TIER_NAMES = ['wooden', 'stone', 'iron', 'diamond', 'netherite'] as const

export const equipBest = defineSimSkill({
  name: 'equip_best',
  description: 'Wield the best sword and wear the best armour you carry',
  args: NO_ARGS,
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
  args: NO_ARGS,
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
