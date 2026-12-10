// Crafting skills: craft and smelt. Registration adapts the body's context to the CraftingContext the
// skills run over; the body core owns the registry and executor.
import { createFacts } from '../../../knowledge/index.js'
import type { BodyContext } from '../../context.js'
import type { SkillRegistry } from '../../skill-registry.js'
import { createBotCraftingContext } from './bot-crafting.js'
import { placeBlockSkill } from './place-block.js'
import { createCraftSkill, createSmeltSkill } from './skill.js'

/** Registers `craft` and `smelt` on the body's skill registry; `version` is the game version for recipes. */
export function registerCraftingSkills(registry: SkillRegistry<BodyContext>, version: string) {
  const craft = createCraftSkill(createFacts(version))
  const smelt = createSmeltSkill()
  registry.register(placeBlockSkill)
  return {
    craft: registry.register({
      ...craft,
      preconditions: (ctx, args) => craft.preconditions(createBotCraftingContext(ctx), args),
      estimate: (ctx, args) => craft.estimate?.(createBotCraftingContext(ctx), args) ?? { seconds: 0 },
      run: (ctx, args, signal) => craft.run(createBotCraftingContext({ ...ctx, signal }), args, signal),
    }),
    smelt: registry.register({
      ...smelt,
      preconditions: (ctx, args) => smelt.preconditions(createBotCraftingContext(ctx), args),
      estimate: (ctx, args) => smelt.estimate?.(createBotCraftingContext(ctx), args) ?? { seconds: 0 },
      run: (ctx, args, signal) => smelt.run(createBotCraftingContext({ ...ctx, signal }), args, signal),
    }),
  }
}
