// The place_block skill: sets one carried block (a chest, a crafting table, a furnace...) down on dry
// ground beside the agent, or in a requested cell when that cell can be reached and takes the block.
import { z } from 'zod'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { placeFromInventory } from './place-station.js'

const PLACE_BLOCK_SECONDS = 8

const PlaceBlockArgsSchema = z.object({
  item: z.string().min(1).max(64),
  position: z.object({ x: z.number(), y: z.number(), z: z.number() }).optional(),
})
type PlaceBlockArgs = z.infer<typeof PlaceBlockArgsSchema>

interface PlaceBlockOut {
  readonly placed: string
  readonly at: { readonly x: number; readonly y: number; readonly z: number }
}

function wantedCell(args: PlaceBlockArgs) {
  const at = args.position
  return at && { x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z) }
}

export const placeBlockSkill: SkillSpec<BodyContext, PlaceBlockArgs, PlaceBlockOut> = {
  name: 'place_block',
  description:
    'Set one carried block (chest, crafting_table, furnace...) down on dry ground beside you, or at `position` when it can be reached',
  args: PlaceBlockArgsSchema,
  preconditions: (ctx, { item }) =>
    ctx.bot.inventory.items().some((held) => held.name === item) ? [] : [{ need: item, count: 1 }],
  estimate: () => ({ seconds: PLACE_BLOCK_SECONDS }),
  async run(ctx, args, signal) {
    const started = ctx.clock.now()
    const took = () => ctx.clock.now() - started
    try {
      const block = await placeFromInventory({ ...ctx, signal }, args.item, wantedCell(args))
      if (!block)
        return failed('INTERNAL', `could not place ${args.item}: no free ground within reach`, took())
      const { x, y, z } = block.position
      return succeeded({ placed: args.item, at: { x, y, z } }, took())
    } catch (err) {
      if (signal.aborted) return failed('CANCELLED', 'Cancelled by caller', took())
      return failed('INTERNAL', `could not place ${args.item}: ${errorMessage(err)}`, took())
    }
  },
}
