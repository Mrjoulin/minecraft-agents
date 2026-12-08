// use_portal: walk into the nearest lit portal (a remembered one when none is in sight), wait for the dimension
// change, record which portal leads where and step off the arrival portal so the next call can enter it again.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { errorMessage, type Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import type { PortalMemory } from './links.js'
import {
  blockName,
  dimensionOf,
  goals,
  nearestPortalBlock,
  PORTAL_BLOCKS,
  waitUntil,
  walkToCell,
  walkToGoal,
} from './world.js'

const SEARCH_RADIUS_BLOCKS = 48
const ARRIVAL_SEARCH_RADIUS_BLOCKS = 10
const ENTER_ATTEMPTS = 3
/** Survival players stand in a portal for 4 s before it takes them; loading the new dimension adds a few. */
const PORTAL_WAIT_MS = 14_000
const ARRIVAL_WAIT_MS = 25_000
const CHUNK_WAIT_MS = 15_000
const SETTLE_MS = 600
const STEP_OFF_BLOCKS = 4
const STEP_OFF_TIMEOUT_MS = 10_000
const REMEMBERED_WALK_TIMEOUT_MS = 90_000

export interface UsePortalOut {
  readonly from: string
  readonly to: string
  /** The portal block the bot arrived at. */
  readonly arrival: Position
}

export type PortalUseContext = BodyContext & { readonly memory: PortalMemory }

function changedFrom(ctx: BodyContext, dimension: string): () => boolean {
  return () => dimensionOf(ctx) !== dimension
}

/** Finds a portal in sight, or walks to the one remembered for this dimension and looks again. */
async function locatePortal(ctx: PortalUseContext, dimension: string): Promise<Position | null> {
  const seen = nearestPortalBlock(ctx, SEARCH_RADIUS_BLOCKS)
  if (seen) return seen
  const remembered = ctx.memory.latestIn(dimension)
  if (!remembered) return null
  const goal = new goals.GoalNear(remembered.position.x, remembered.position.y, remembered.position.z, 3)
  await walkToGoal(ctx, goal, 'walk to a remembered portal', REMEMBERED_WALK_TIMEOUT_MS)
  return nearestPortalBlock(ctx, SEARCH_RADIUS_BLOCKS)
}

/** One try at standing in the portal block until the dimension changes. */
async function standInPortal(ctx: BodyContext, portal: Position, dimension: string): Promise<boolean> {
  const changed = changedFrom(ctx, dimension)
  await walkToCell(ctx, portal, 'walk into the portal')
  return changed() || (await waitUntil(ctx, changed, PORTAL_WAIT_MS))
}

function standingInPortal(ctx: BodyContext): boolean {
  const feet = ctx.bot.entity.position.floored()
  return PORTAL_BLOCKS.has(blockName(ctx, feet) ?? '')
}

async function enter(ctx: PortalUseContext, portal: Position, dimension: string): Promise<boolean> {
  // A portal only takes someone who walks in, so leave the one the bot stands in first.
  if (standingInPortal(ctx)) await stepOff(ctx, toPosition(ctx.bot.entity.position))
  for (let attempt = 0; attempt < ENTER_ATTEMPTS && !ctx.signal?.aborted; attempt++) {
    if (await standInPortal(ctx, portal, dimension)) return true
  }
  return false
}

/** After the change: the new dimension's chunks are loaded and the bot stands on something. */
async function arrived(ctx: BodyContext, dimension: string): Promise<boolean> {
  if (!(await waitUntil(ctx, changedFrom(ctx, dimension), ARRIVAL_WAIT_MS))) return false
  // `entity` is undefined while the new dimension loads, although the typings say otherwise.
  const loaded = () => {
    const entity = ctx.bot.entity as BodyContext['bot']['entity'] | undefined
    return entity !== undefined && ctx.bot.blockAt(entity.position) !== null
  }
  const ready = await waitUntil(ctx, loaded, CHUNK_WAIT_MS)
  await ctx.clock.sleep(SETTLE_MS)
  return ready
}

/** Walks a few blocks away from the portal; the portal only works again once the bot has left it. */
async function stepOff(ctx: BodyContext, from: Position): Promise<void> {
  const goal = new goals.GoalInvert(new goals.GoalNear(from.x, from.y, from.z, STEP_OFF_BLOCKS))
  await walkToGoal(ctx, goal, 'step off the portal', STEP_OFF_TIMEOUT_MS)
}

function arrivalPortal(ctx: BodyContext): Position {
  const feet = ctx.bot.entity.position.floored()
  const here = { x: feet.x, y: feet.y, z: feet.z }
  if (PORTAL_BLOCKS.has(blockName(ctx, here) ?? '')) return here
  return nearestPortalBlock(ctx, ARRIVAL_SEARCH_RADIUS_BLOCKS) ?? here
}

function refusedByPersona(ctx: BodyContext, dimension: string): boolean {
  return dimension === 'overworld' && ctx.hooks?.avoids?.('nether') === true
}

/** Steps through the nearest lit portal to the other dimension. */
export async function usePortal(ctx: PortalUseContext): Promise<SkillResult<UsePortalOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  if (ctx.signal?.aborted) return failed('CANCELLED', 'use_portal cancelled', 0)
  const from = dimensionOf(ctx)
  if (refusedByPersona(ctx, from))
    return failed('REFUSED', 'You could not make yourself go into the Nether.', took())
  try {
    const portal = await locatePortal(ctx, from)
    if (!portal) return failed('TARGET_GONE', 'No lit portal in sight and none remembered here', took())
    const origin = { dimension: from, position: portal }
    if (!(await enter(ctx, portal, from)) || !(await arrived(ctx, from))) {
      if (ctx.signal?.aborted) return failed('CANCELLED', 'use_portal cancelled', took())
      return failed('TIMEOUT', 'The portal did not take the bot to another dimension', took())
    }
    const to = dimensionOf(ctx)
    const arrival = arrivalPortal(ctx)
    ctx.memory.link(origin, { dimension: to, position: arrival })
    ctx.reportProgress?.({ portalLink: { from, to, entered: portal, arrival } })
    if (to !== 'the_end') await stepOff(ctx, arrival)
    return succeeded({ from, to, arrival }, took())
  } catch (err) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'use_portal cancelled', took())
    return failed('INTERNAL', `use_portal failed: ${errorMessage(err)}`, took())
  }
}
