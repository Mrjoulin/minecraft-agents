// A trip of fifteen minutes empties the hunger bar, and a starved bot dies from the first small fall. A long skill
// eats for itself between its phases; nothing else is looking after the body while it runs.
import type { BodyContext } from '../../context.js'
import { eatSkill, isMealAvailable } from '../survival/index.js'

const HUNGRY_BELOW = 14
const FULL_AT = 18
const MAX_MEALS = 4

/** Eats until the hunger bar is nearly full or the food runs out; records the state it found. */
export async function eatWhenHungry(ctx: BodyContext, signal: AbortSignal, phase: string): Promise<void> {
  const { bot } = ctx
  ctx.record('body', { where: 'stronghold.upkeep', phase, health: bot.health, food: bot.food })
  for (let meals = 0; meals < MAX_MEALS && bot.food < FULL_AT && bot.food <= HUNGRY_BELOW; meals += 1) {
    signal.throwIfAborted()
    if (!isMealAvailable(ctx)) return
    const meal = await eatSkill.run(ctx, {}, signal)
    if (!meal.ok) return
  }
}
