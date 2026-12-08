// How long a craft or smelt takes, in seconds, so the executor's deadline covers the real work:
// walking to a table or furnace, placing one, each craft, and the furnace's ten seconds per item.
import type { CraftPlan } from './planner.js'

const SECONDS_PER_CRAFT = 6
const SECONDS_PER_SMELTED_ITEM = 11
/** Walking to, finding or making and placing a crafting table or a furnace. */
const STATION_SETUP_SECONDS = 45
const MIN_SECONDS = 10

export function smeltSeconds(count: number): number {
  return STATION_SETUP_SECONDS + count * SECONDS_PER_SMELTED_ITEM
}

/** Seconds for a whole plan; an unplannable item gets the minimum. */
export function planSeconds(plan: CraftPlan): number {
  if (!plan.ok) return MIN_SECONDS
  const total = plan.steps.reduce((sum, step) => {
    if (step.kind === 'smelt') return sum + smeltSeconds(step.count)
    return sum + step.crafts * SECONDS_PER_CRAFT + (step.atTable ? STATION_SETUP_SECONDS : 0)
  }, 0)
  return Math.max(MIN_SECONDS, total)
}
