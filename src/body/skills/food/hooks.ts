// Persona hook surface for food skills: they ask the shared SkillHooks contract and refuse with the
// shared REFUSED code, so the refusal is visible to the commander. The executor already asks
// `beforeSkill`; this check keeps the skill safe when it is called directly.
import type { BodyContext } from '../../context.js'

/** True when the worker will not kill animals for food (the animal lover). */
export function huntingRefused(ctx: BodyContext): boolean {
  return ctx.hooks?.avoids?.('killing_animals') === true
}
