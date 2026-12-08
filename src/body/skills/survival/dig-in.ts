// Digging in for the night: three blocks straight down, the top block put back as a lid, out again by
// pillaring up on the dug blocks. Needs no carried blocks, only ground the carried tools can dig.
import type { Vec3 } from 'vec3'
import { errorMessage, withTimeout, type Position } from '../../../runtime/index.js'
import { noteBodyIssue, toVec3, type BodyContext } from '../../context.js'
import { canHarvest, digAt, isLiquid, walkTo, withDryMovements } from '../mining/index.js'
import { equipPlaceable, pillarUp } from '../navigation/index.js'
import { HOLE_DEPTH, holeProblem, planHole, type CellLookup, type HolePlan } from './hole-plan.js'
import { fullBlock, isSheltered, nearbyRefugeSites } from './shelter.js'

const LID_TIMEOUT_MS = 5_000

export interface Hole {
  readonly foot: Position
  readonly lid: Position
}

export type DigInOutcome = Hole | 'blocked' | 'avoided' | 'interrupted'

const AIR = /^(air|cave_air|void_air)$/

export function cellLookup(ctx: BodyContext): CellLookup {
  return (position) => {
    const block = ctx.bot.blockAt(toVec3(position))
    if (!block) return null
    return {
      name: block.name,
      full: fullBlock(block),
      liquid: isLiquid(block.name),
      harvestable: canHarvest(ctx, block.name),
    }
  }
}

const toPosition = (v: Vec3): Position => ({ x: v.x, y: v.y, z: v.z })

/** The nearest standable cell (feet first) with ground that takes a hole, and its plan. */
function findSite(ctx: BodyContext): { readonly feet: Position; readonly plan: HolePlan } | null {
  const lookup = cellLookup(ctx)
  const open = (p: Position) => AIR.test(lookup(p)?.name ?? '')
  for (const site of nearbyRefugeSites(ctx.bot.entity.position, true)) {
    const feet = toPosition(site)
    if (!open(feet) || !open({ ...feet, y: feet.y + 1 })) continue
    const plan = planHole(feet, lookup)
    if (plan) return { feet, plan }
  }
  return null
}

async function putLid(ctx: BodyContext, plan: HolePlan): Promise<boolean> {
  if (!(await equipPlaceable(ctx))) return false
  const against = ctx.bot.blockAt(toVec3(plan.lidAgainst))
  if (!against) return false
  const face = toVec3(plan.lid).minus(toVec3(plan.lidAgainst))
  try {
    await withTimeout(ctx.bot.placeBlock(against, face), LID_TIMEOUT_MS, 'hole lid')
  } catch (err) {
    // The server often confirms the block after placeBlock gives up waiting; the check below decides.
    noteBodyIssue(ctx, 'dig_in.lid', errorMessage(err))
  }
  return fullBlock(ctx.bot.blockAt(toVec3(plan.lid)))
}

async function digDown(ctx: BodyContext, plan: HolePlan, signal: AbortSignal): Promise<boolean> {
  for (const cell of plan.dig) {
    if (signal.aborted) return false
    if (!(await digAt(ctx, cell)) || !(await walkTo(ctx, cell, 'dig in'))) return false
  }
  return true
}

/** Digs in near the agent and closes the lid; a persona that avoids caves will not. */
export async function digIn(ctx: BodyContext, signal: AbortSignal): Promise<DigInOutcome> {
  if (ctx.hooks?.avoids?.('caves') === true) return 'avoided'
  return withDryMovements(ctx, async () => {
    const site = findSite(ctx)
    if (!site) return 'blocked'
    if (!(await walkTo(ctx, site.feet, 'dig in site'))) return signal.aborted ? 'interrupted' : 'blocked'
    // Re-check where the agent really stands: the walk may have ended a block off.
    const plan = planHole(toPosition(ctx.bot.entity.position.floored()), cellLookup(ctx))
    if (!plan) return 'blocked'
    if (!(await digDown(ctx, plan, signal))) return signal.aborted ? 'interrupted' : 'blocked'
    if (!(await putLid(ctx, plan))) return 'blocked'
    return isSheltered(ctx.bot, toVec3(plan.foot)) ? { foot: plan.foot, lid: plan.lid } : 'blocked'
  })
}

/** Why no hole can be dug where the agent stands; for the failure message. */
export function holeProblemHere(ctx: BodyContext): string {
  return holeProblem(toPosition(ctx.bot.entity.position.floored()), cellLookup(ctx)) ?? 'no site nearby'
}

/** Opens the lid and pillars up out of the hole on the dug blocks. */
export async function climbOut(ctx: BodyContext, hole: Hole): Promise<boolean> {
  if (!(await digAt(ctx, hole.lid))) return false
  const climbed = await pillarUp(ctx, HOLE_DEPTH)
  if (!climbed.ok) noteBodyIssue(ctx, 'dig_in.climb', climbed.detail)
  return climbed.ok
}
