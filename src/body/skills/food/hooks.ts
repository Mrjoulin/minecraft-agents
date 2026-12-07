// Persona hook surface for food skills. Lane 4 owns the general hook contract; until it lands,
// skills only read the optional fields they understand and refuse with the shared REFUSED code.
import type { BodyContext } from '../../context.js'

interface FoodHooks {
  /** The animal lover will not hunt animals for food. */
  readonly refusesHunting?: boolean
  /** The animal lover prefers shearing to killing sheep. */
  readonly prefersShearing?: boolean
}

function foodHooks(ctx: BodyContext): FoodHooks | null {
  const hooks = ctx.hooks
  if (typeof hooks !== 'object' || hooks === null) return null
  return hooks
}

export function huntingRefused(ctx: BodyContext): boolean {
  return foodHooks(ctx)?.refusesHunting === true
}
