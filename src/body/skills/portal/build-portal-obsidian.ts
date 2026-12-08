// build_portal_obsidian: pick a flat open spot near the builder, set a 4 x 5 obsidian frame (10 blocks) into the
// ground and light it with flint and steel. The ground blocks the bottom row replaces give the scaffold block
// that holds the top row while it is placed, so the skill needs nothing but the obsidian and the lighter.
import {
  failed,
  succeeded,
  type FailureCode,
  type Missing,
  type SkillResult,
} from '../../../contracts/index.js'
import { errorMessage, type Position } from '../../../runtime/index.js'
import { countItems, toPosition, type BodyContext } from '../../context.js'
import { awaitAbortable } from '../prototype/abortable.js'
import { digAt } from '../mining/dig.js'
import {
  buildSteps,
  clearCells,
  FRAME_OBSIDIAN,
  frameCells,
  ignitionBlock,
  interiorCells,
  pitCells,
  scaffoldCell,
  standCell,
  type PortalSite,
} from './layout.js'
import type { PortalMemory } from './links.js'
import { findPortalSite, isClearable } from './site.js'
import {
  blockName,
  dimensionOf,
  equipNamed,
  nearestPortalBlock,
  placeStep,
  probeOf,
  toVec,
  waitUntil,
  walkToCell,
} from './world.js'

const LIGHTER = 'flint_and_steel'
const SCAFFOLD_BLOCKS =
  /^(dirt|coarse_dirt|cobblestone|cobbled_deepslate|stone|andesite|diorite|granite|netherrack|sandstone|red_sandstone|.*_planks)$/
const EXISTING_PORTAL_RADIUS = 12
const LIGHT_WAIT_MS = 4_000
const LIGHT_ATTEMPTS = 2
const PLACE_ATTEMPTS = 2
const LIGHT_CURSOR = { x: 0.5, y: 1, z: 0.5 } as const

export interface BuildPortalOut {
  /** Opening block (lowest, first of the portal blocks) the portal can be entered at. */
  readonly portal: Position
  readonly lit: true
  /** True when a lit portal already stood nearby and nothing was built. */
  readonly reused: boolean
}

export type PortalBuildContext = BodyContext & { readonly memory: PortalMemory }

/** What the skill still needs from the inventory. */
export function missingForObsidianPortal(ctx: BodyContext): readonly Missing[] {
  const obsidian = countItems(ctx.bot, /^obsidian$/)
  return [
    ...(obsidian < FRAME_OBSIDIAN ? [{ need: 'obsidian', count: FRAME_OBSIDIAN - obsidian }] : []),
    ...(countItems(ctx.bot, new RegExp(`^${LIGHTER}$`)) < 1 ? [{ need: LIGHTER, count: 1 }] : []),
  ]
}

function scaffoldItem(ctx: BodyContext): string | null {
  return ctx.bot.inventory.items().find((item) => SCAFFOLD_BLOCKS.test(item.name))?.name ?? null
}

async function clearPlants(ctx: BodyContext, site: PortalSite): Promise<void> {
  for (const cell of clearCells(site)) {
    if (isClearable(blockName(ctx, cell))) await digAt(ctx, cell)
  }
}

/** Digs the two ground blocks of the bottom row and, if nothing to build a scaffold from is carried, picks up the drops. */
async function digPit(ctx: BodyContext, site: PortalSite): Promise<void> {
  const pit = pitCells(site)
  for (const cell of pit) await digAt(ctx, cell)
  if (scaffoldItem(ctx)) return
  for (const cell of pit) await walkToCell(ctx, cell, 'collect pit drops')
  await walkToCell(ctx, standCell(site), 'return to the frame')
}

async function placeAll(ctx: BodyContext, site: PortalSite, scaffold: string): Promise<string | null> {
  for (const step of buildSteps(site)) {
    const item = step.material === 'obsidian' ? 'obsidian' : scaffold
    let done = false
    for (let attempt = 0; attempt < PLACE_ATTEMPTS && !done; attempt++)
      done = await placeStep(ctx, step, item)
    if (!done) return `Could not place ${item} at ${step.target.x} ${step.target.y} ${step.target.z}`
  }
  return null
}

function frameIsComplete(ctx: BodyContext, site: PortalSite): boolean {
  return frameCells(site).every((cell) => blockName(ctx, cell) === 'obsidian')
}

function portalIsLit(ctx: BodyContext, site: PortalSite): boolean {
  return interiorCells(site).every((cell) => blockName(ctx, cell) === 'nether_portal')
}

async function light(ctx: BodyContext, site: PortalSite): Promise<boolean> {
  if (!(await equipNamed(ctx, LIGHTER))) return false
  const base = ctx.bot.blockAt(toVec(ignitionBlock(site)))
  if (!base) return false
  for (let attempt = 0; attempt < LIGHT_ATTEMPTS; attempt++) {
    const cursor = toVec(LIGHT_CURSOR)
    await awaitAbortable(() => ctx.bot.activateBlock(base, toVec({ x: 0, y: 1, z: 0 }), cursor), ctx.signal)
    if (await waitUntil(ctx, () => portalIsLit(ctx, site), LIGHT_WAIT_MS)) return true
  }
  return false
}

async function prepareSite(ctx: BodyContext, site: PortalSite): Promise<string | null> {
  if (!(await walkToCell(ctx, standCell(site), 'walk to the portal site')))
    return 'Could not walk to the site'
  await clearPlants(ctx, site)
  await digPit(ctx, site)
  return scaffoldItem(ctx) ? null : 'No block to use as a scaffold (dirt, cobblestone, planks...)'
}

interface Problem {
  readonly code: FailureCode
  readonly detail: string
}

async function construct(ctx: PortalBuildContext, site: PortalSite): Promise<Problem | null> {
  const prepared = await prepareSite(ctx, site)
  const scaffold = scaffoldItem(ctx)
  if (prepared || !scaffold) return { code: 'NO_MATERIAL', detail: prepared ?? 'No scaffold block' }
  const problem = await placeAll(ctx, site, scaffold)
  if (problem) return { code: 'INTERNAL', detail: problem }
  await digAt(ctx, scaffoldCell(site))
  if (!frameIsComplete(ctx, site)) return { code: 'INTERNAL', detail: 'The obsidian frame is incomplete' }
  return (await light(ctx, site)) ? null : { code: 'INTERNAL', detail: 'The frame did not light' }
}

/** Builds and lights an obsidian portal near the bot. */
export async function buildPortalObsidian(ctx: PortalBuildContext): Promise<SkillResult<BuildPortalOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  if (ctx.signal?.aborted) return failed('CANCELLED', 'build_portal_obsidian cancelled', 0)
  const dimension = dimensionOf(ctx)
  if (dimension === 'the_end') return failed('NO_PATH', 'A Nether portal cannot be lit in the End', took())
  const existing = nearestPortalBlock(ctx, EXISTING_PORTAL_RADIUS)
  if (existing && blockName(ctx, existing) === 'nether_portal') {
    ctx.memory.remember({ dimension, position: existing })
    return succeeded({ portal: existing, lit: true, reused: true }, took())
  }
  const missing = missingForObsidianPortal(ctx)
  if (missing.length > 0) {
    return failed('NO_MATERIAL', `Missing: ${missing.map((m) => `${m.count} ${m.need}`).join(', ')}`, took())
  }
  const site = findPortalSite(probeOf(ctx), toPosition(ctx.bot.entity.position))
  if (!site) return failed('NO_PATH', 'No flat, dry, open spot for a portal nearby', took())
  try {
    const failure = await construct(ctx, site)
    if (failure) return failed(failure.code, failure.detail, took())
  } catch (err) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'build_portal_obsidian cancelled', took())
    return failed('INTERNAL', `build_portal_obsidian failed: ${errorMessage(err)}`, took())
  }
  const portal = interiorCells(site)[0] ?? ignitionBlock(site)
  ctx.memory.remember({ dimension, position: portal })
  ctx.reportProgress?.({ portalBuilt: portal, dimension, origin: site.origin, axis: site.axis })
  return succeeded({ portal, lit: true, reused: false }, took())
}
