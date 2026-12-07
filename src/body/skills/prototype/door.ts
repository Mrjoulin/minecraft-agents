// Commander's finishing touch: crafting table at camp, then a door in the hut's door gap.
import type { DoorResult, DoorSpots } from '../../../contracts/index.js'
import { CRAFTING_TABLE, DOOR, LOGS, PLANKS, PLANKS_PER_LOG } from '../../../knowledge/index.js'
import { offset, type Position } from '../../../runtime/index.js'
import { countItems, toVec3, type BodyContext } from '../../context.js'
import { withdrawFromChest } from './chests.js'
import { craftAtTable, craftPlanks, craftTable } from './crafting.js'
import { isBuilt, placeAt } from './building.js'

const DOOR_LOGS = 5
const PLANKS_PER_DOOR = 6
// Where the crafting table may go if its preferred spot is blocked (offsets from the preferred spot).
const TABLE_FALLBACKS: readonly (readonly [number, number])[] = Object.freeze([
  [0, 0],
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
  [1, 1],
  [-1, 1],
])

const tableSpots = (preferred: Position) => TABLE_FALLBACKS.map(([dx, dz]) => offset(preferred, dx, 0, dz))

async function placeTable(ctx: BodyContext, preferred: Position): Promise<Position | null> {
  const existing = tableSpots(preferred).find((p) => isBuilt(ctx, p, CRAFTING_TABLE))
  if (existing) return existing
  if (!(await craftTable(ctx))) return null
  for (const spot of tableSpots(preferred)) {
    if (ctx.bot.blockAt(toVec3(spot))?.name !== 'air') continue
    if (await placeAt(ctx, spot, CRAFTING_TABLE)) return spot
  }
  return null
}

/** Returns `{ ok, step }` so a failure says which step broke. */
export async function craftAndPlaceDoor(
  ctx: BodyContext,
  { chest, table, door }: DoorSpots,
): Promise<DoorResult> {
  if (isBuilt(ctx, door.bottom, DOOR)) return { ok: true, step: 'already there' }
  await withdrawFromChest(ctx, chest, LOGS, Math.max(0, DOOR_LOGS - countItems(ctx.bot, LOGS)))
  await craftPlanks(ctx, DOOR_LOGS * PLANKS_PER_LOG)
  const tableAt = await placeTable(ctx, table)
  if (!tableAt) return { ok: false, step: 'crafting table' }
  // A door needs 6 planks of a single wood type.
  const plank = ctx.bot.inventory
    .items()
    .filter((i) => PLANKS.test(i.name))
    .sort((a, b) => b.count - a.count)[0]
  if (!plank || plank.count < PLANKS_PER_DOOR)
    return { ok: false, step: 'not enough planks of one wood type' }
  if (!(await craftAtTable(ctx, plank.name.replace(/_planks$/, '_door'), tableAt))) {
    return { ok: false, step: 'crafting the door' }
  }
  return { ok: await placeAt(ctx, door.bottom, DOOR), step: 'hanging the door' }
}
