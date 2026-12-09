// shear_sheep: shear sheep for wool without killing them. The animal-lover persona can prefer this
// skill, and it never returns REFUSED because it is the non-lethal option.
import type { Bot } from 'mineflayer'
import pathfinderPkg from 'mineflayer-pathfinder'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { countItems, noteBodyIssue, type BodyContext } from '../../context.js'
import { woolPattern } from './animals.js'

const { goals } = pathfinderPkg

const SEARCH_RADIUS = 32
const SHEAR_RANGE = 3
const SHEAR_WAIT_MS = 400
const MAX_SHEEP_ATTEMPTS = 32
/** How long to look for the first sheep: summoned animals may not be in the entity list yet. */
const SIGHT_WAIT_MS = 3_000
const SIGHT_POLL_MS = 250

type Entity = Bot['entity']

export interface ShearArgs {
  readonly count: number
}

export interface ShearOut {
  readonly sheared: number
  readonly wool: number
}

function nearestSheep(ctx: BodyContext, exclude: ReadonlySet<number>): Entity | null {
  const here = ctx.bot.entity.position
  return (
    Object.values(ctx.bot.entities)
      .filter((entity) => entity.name === 'sheep' && !exclude.has(entity.id))
      .filter((entity) => entity.position.distanceTo(here) <= SEARCH_RADIUS)
      .sort((left, right) => left.position.distanceTo(here) - right.position.distanceTo(here))[0] ?? null
  )
}

async function sightSheep(ctx: BodyContext, exclude: ReadonlySet<number>): Promise<Entity | null> {
  const deadline = ctx.clock.now() + SIGHT_WAIT_MS
  for (;;) {
    const sheep = nearestSheep(ctx, exclude)
    if (sheep || ctx.clock.now() >= deadline || ctx.signal?.aborted) return sheep
    await ctx.clock.sleep(SIGHT_POLL_MS)
  }
}

async function shearOne(ctx: BodyContext, sheep: Entity): Promise<boolean> {
  const before = countItems(ctx.bot, woolPattern())
  ctx.bot.pathfinder.setGoal(new goals.GoalFollow(sheep, 2), true)
  try {
    const deadline = ctx.clock.now() + 15_000
    while (ctx.clock.now() < deadline) {
      if (!ctx.bot.entities[sheep.id]) return false
      if (sheep.position.distanceTo(ctx.bot.entity.position) <= SHEAR_RANGE) {
        await ctx.bot.lookAt(sheep.position.offset(0, 1, 0), true)
        await ctx.bot.activateEntity(sheep)
        await ctx.clock.sleep(SHEAR_WAIT_MS)
        return countItems(ctx.bot, woolPattern()) > before
      }
      await ctx.clock.sleep(250)
    }
    return false
  } catch (err) {
    noteBodyIssue(ctx, 'shear', err)
    return false
  } finally {
    ctx.bot.pathfinder.setGoal(null)
  }
}

/** Shears up to `count` sheep; already-sheared sheep are skipped. */
export async function shearSheep(ctx: BodyContext, args: ShearArgs): Promise<SkillResult<ShearOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  const shears = ctx.bot.inventory.items().find((item) => item.name === 'shears')
  if (!shears) return failed('NO_MATERIAL', 'Need shears', 0)
  try {
    await ctx.bot.equip(shears, 'hand')
  } catch (err) {
    noteBodyIssue(ctx, 'shear.equip', err)
    return failed('NO_TOOL', 'Could not equip shears', took())
  }
  const before = countItems(ctx.bot, woolPattern())
  const missed = new Set<number>()
  let attempts = 0
  while (countItems(ctx.bot, woolPattern()) - before < args.count && attempts < MAX_SHEEP_ATTEMPTS) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'shear cancelled', took())
    const sheep = attempts === 0 ? await sightSheep(ctx, missed) : nearestSheep(ctx, missed)
    if (!sheep) break
    if (!(await shearOne(ctx, sheep))) missed.add(sheep.id)
    attempts += 1
  }
  const wool = countItems(ctx.bot, woolPattern()) - before
  return wool >= args.count
    ? succeeded({ sheared: attempts, wool }, took())
    : failed('TARGET_GONE', `Sheared ${wool} of ${args.count} wool`, took())
}
