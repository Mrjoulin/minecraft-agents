// eat: take one food item from the inventory and consume it. The needs chain decides when to call it.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { withTimeout } from '../../../runtime/index.js'
import { noteBodyIssue, type BodyContext } from '../../context.js'

const FOOD = /^(cooked_beef|beef|cooked_porkchop|porkchop|bread|baked_potato|apple|golden_apple|carrot)$/
const EQUIP_TIMEOUT_MS = 5_000
const EAT_TIMEOUT_MS = 10_000

export interface EatOut {
  readonly ate: boolean
}

/** Equips a food item and eats it. */
export async function eat(ctx: BodyContext): Promise<SkillResult<EatOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  if (ctx.signal?.aborted) return failed('CANCELLED', 'eat cancelled', 0)
  if (ctx.bot.food >= 20) return succeeded({ ate: false }, took())
  const food = ctx.bot.inventory.items().find((item) => FOOD.test(item.name))
  if (!food) return failed('NO_MATERIAL', 'No food in the inventory', took())
  try {
    await withTimeout(ctx.bot.equip(food, 'hand'), EQUIP_TIMEOUT_MS, 'equip food')
    await withTimeout(ctx.bot.consume(), EAT_TIMEOUT_MS, 'eat')
    return succeeded({ ate: true }, took())
  } catch (err) {
    noteBodyIssue(ctx, 'eat', err)
    return failed('INTERNAL', `Could not eat ${food.name}`, took())
  }
}
