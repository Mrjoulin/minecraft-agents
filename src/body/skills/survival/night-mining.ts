// Mining from a dug-in hole while the night passes: short tunnels at the bottom of the hole that never
// open into a cave or water, ore in their walls dug on the way, and back under the lid before dawn.
import type { Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { canHarvest, checkFooting, digAt, tunnelFoot, walkTo } from '../mining/index.js'
import { cellLookup, type Hole } from './dig-in.js'
import { oreProbes, stepStaysClosed } from './hole-plan.js'

/** Steps per tunnel; long enough to find ore, short enough to walk back before dawn. */
const TUNNEL_STEPS = 12
const DIRECTIONS = Object.freeze([
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const)
const ORE = /_ore$/

type Items = Readonly<Record<string, number>>

function itemCounts(ctx: BodyContext): Items {
  const counts: Record<string, number> = {}
  for (const item of ctx.bot.inventory.items()) counts[item.name] = (counts[item.name] ?? 0) + item.count
  return counts
}

/** What the agent holds now and did not hold before: the night's haul. */
export function gained(before: Items, after: Items): Items {
  return Object.fromEntries(
    Object.entries(after)
      .map(([name, count]) => [name, count - (before[name] ?? 0)] as const)
      .filter(([, more]) => more > 0),
  )
}

async function digOres(ctx: BodyContext, foot: Position, dx: number, dz: number): Promise<void> {
  const lookup = cellLookup(ctx)
  for (const probe of oreProbes(foot, dx, dz)) {
    const facts = lookup(probe)
    if (facts && ORE.test(facts.name) && canHarvest(ctx, facts.name)) await digAt(ctx, probe)
  }
}

async function step(ctx: BodyContext, from: Position, dx: number, dz: number): Promise<Position | null> {
  const next = tunnelFoot(from, dx, dz)
  const lookup = cellLookup(ctx)
  if (!checkFooting(next, lookup).safe || !stepStaysClosed(next, dx, dz, lookup)) return null
  const head = { ...next, y: next.y + 1 }
  if (!(await digAt(ctx, head)) || !(await digAt(ctx, next))) return null
  return (await walkTo(ctx, next, 'night tunnel')) ? next : null
}

interface Heading {
  readonly dx: number
  readonly dz: number
}

/** One tunnel from the hole; stops at rock it cannot keep closed, at its length, or when `done`. */
async function tunnel(ctx: BodyContext, hole: Hole, { dx, dz }: Heading, done: () => boolean) {
  let at = hole.foot
  for (let i = 0; i < TUNNEL_STEPS && !done(); i++) {
    const next = await step(ctx, at, dx, dz)
    if (!next) break
    at = next
    await digOres(ctx, at, dx, dz)
  }
  if (at !== hole.foot) await walkTo(ctx, hole.foot, 'back to the hole')
}

/**
 * Tunnels from the hole in each direction in turn until `done` (dawn, danger or cancel) and returns
 * what was gained. A persona that avoids caves digs no tunnels.
 */
export async function mineFromHole(ctx: BodyContext, hole: Hole, done: () => boolean): Promise<Items> {
  const before = itemCounts(ctx)
  if (ctx.hooks?.avoids?.('caves') === true) return {}
  for (const [dx, dz] of DIRECTIONS) {
    if (done()) break
    await tunnel(ctx, hole, { dx, dz }, done)
  }
  return gained(before, itemCounts(ctx))
}
