// farm_crops: harvest mature wheat and replant seeds on the farmland below it. The agent decides
// when to farm; this skill only does the block work in reach.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { withTimeout } from '../../../runtime/index.js'
import { noteBodyIssue, type BodyContext } from '../../context.js'

const SEARCH_RADIUS = 32
const SEARCH_COUNT = 24
const WHEAT_AGE = 7
const EQUIP_TIMEOUT_MS = 5_000
const INTERACT_WAIT_MS = 250

export interface FarmOut {
  readonly harvested: number
  readonly replanted: number
}

function ageOf(block: { getProperties: () => Record<string, string | number | boolean> }): number {
  const properties = block.getProperties()
  return Number(properties.age ?? 0)
}

/** Harvests mature wheat and plants a seed back on each farmland block. */
export async function farmCrops(ctx: BodyContext): Promise<SkillResult<FarmOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  if (ctx.signal?.aborted) return failed('CANCELLED', 'farm_crops cancelled', 0)
  const positions = ctx.bot.findBlocks({
    matching: (block) => block.name === 'wheat',
    maxDistance: SEARCH_RADIUS,
    count: SEARCH_COUNT,
  })
  let harvested = 0
  let replanted = 0
  for (const position of positions) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'farm_crops cancelled', took())
    const crop = ctx.bot.blockAt(position)
    if (!crop || crop.name !== 'wheat' || ageOf(crop) < WHEAT_AGE) continue
    const farmland = ctx.bot.blockAt(position.offset(0, -1, 0))
    if (!farmland || farmland.name !== 'farmland') continue
    try {
      await ctx.bot.dig(crop)
      harvested += 1
      const seeds = ctx.bot.inventory.items().find((item) => item.name === 'wheat_seeds')
      if (!seeds) continue
      await withTimeout(ctx.bot.equip(seeds, 'hand'), EQUIP_TIMEOUT_MS, 'equip seeds')
      await ctx.bot.activateBlock(farmland)
      await ctx.clock.sleep(INTERACT_WAIT_MS)
      replanted += 1
    } catch (err) {
      noteBodyIssue(ctx, 'farm.harvest', err)
    }
  }
  return succeeded({ harvested, replanted }, took())
}
