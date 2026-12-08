// Crafting stations: finding a crafting table or a furnace that stands nearby, walking to it, and making
// and placing one when none does. A station already in the world is reused; a placed one stays.
import { LOGS, PLANKS } from '../../../knowledge/index.js'
import { noteBodyIssue, countItems, type Block, type BodyContext } from '../../context.js'
import { craftPlanks, craftTable, craftWithRetry, goNear } from '../prototype/index.js'
import { placeFromInventory } from './place-station.js'

/** How far away a table or furnace may stand and still be walked to. */
const STATION_SEARCH_BLOCKS = 24
const STATION_REACH_BLOCKS = 2
const STATION_WALK_TIMEOUT_MS = 30_000
const TABLE = 'crafting_table'
const FURNACE = 'furnace'
const PLANKS_FOR_TABLE = 4

type Recipe = ReturnType<BodyContext['bot']['recipesFor']>[number]

/** The nearest block called `name` within `radius`, or null. */
function findStation(ctx: BodyContext, name: string, radius = STATION_SEARCH_BLOCKS): Block | null {
  const id = ctx.bot.registry.blocksByName[name]?.id
  return id === undefined ? null : ctx.bot.findBlock({ matching: id, maxDistance: radius })
}

function carried(ctx: BodyContext, name: string): number {
  return countItems(ctx.bot, new RegExp(`^${name}$`))
}

/** True when a table stands within walking reach or is carried: no table has to be made. */
export function tableInReach(ctx: BodyContext): boolean {
  return findStation(ctx, TABLE) !== null || carried(ctx, TABLE) > 0
}

/** True when a table is near, carried, or can be crafted from carried wood. */
export function canProvideTable(ctx: BodyContext): boolean {
  if (findStation(ctx, TABLE) || carried(ctx, TABLE) > 0) return true
  return countItems(ctx.bot, PLANKS) >= PLANKS_FOR_TABLE || countItems(ctx.bot, LOGS) > 0
}

async function walkTo(ctx: BodyContext, block: Block): Promise<boolean> {
  const { x, y, z } = block.position
  return goNear(ctx, { x, y, z }, STATION_REACH_BLOCKS, STATION_WALK_TIMEOUT_MS)
}

async function makeTable(ctx: BodyContext): Promise<boolean> {
  if (carried(ctx, TABLE) > 0) return true
  if (countItems(ctx.bot, PLANKS) < PLANKS_FOR_TABLE) await craftPlanks(ctx, PLANKS_FOR_TABLE)
  return craftTable(ctx)
}

/** Notes why a station could not be provided and returns null. */
function noStation(ctx: BodyContext, why: string): null {
  noteBodyIssue(ctx, 'craft.station', why)
  return null
}

/** Walks to a table, or sets one down beside the agent; null when neither works. */
export async function ensureTable(ctx: BodyContext): Promise<Block | null> {
  const near = findStation(ctx, TABLE)
  if (near && (await walkTo(ctx, near))) return near
  if (!(await makeTable(ctx))) return noStation(ctx, 'no crafting table could be made')
  return (await placeFromInventory(ctx, TABLE)) ?? noStation(ctx, 'no crafting table could be placed')
}

async function makeFurnace(ctx: BodyContext): Promise<boolean> {
  if (carried(ctx, FURNACE) > 0) return true
  const table = await ensureTable(ctx)
  const item = ctx.bot.registry.itemsByName[FURNACE]
  const recipe: Recipe | undefined = item ? ctx.bot.recipesFor(item.id, null, 1, table)[0] : undefined
  if (!table || !recipe) return false
  await craftWithRetry(ctx, recipe, table)
  return true
}

/** Walks to a furnace, or sets one down (crafting it from cobblestone at a table); null when impossible. */
export async function ensureFurnace(ctx: BodyContext): Promise<Block | null> {
  const near = findStation(ctx, FURNACE)
  if (near && (await walkTo(ctx, near))) return near
  try {
    if (!(await makeFurnace(ctx)))
      return noStation(ctx, 'no furnace could be made (8 cobblestone and a table)')
  } catch (err) {
    ctx.signal?.throwIfAborted()
    noteBodyIssue(ctx, 'craft.furnace', err)
    return null
  }
  return (await placeFromInventory(ctx, FURNACE)) ?? noStation(ctx, 'no furnace could be placed')
}
