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
const MAX_SHEEP_ATTEMPTS = 4

type Entity = Bot['entity']

export interface ShearArgs {
  readonly count: number
}

export interface ShearOut {
  readonly sheared: number
  readonly wool: number
}

function nearestSheep(ctx: BodyContext): Entity | null {
  const here = ctx.bot.entity.position
  return (
    Object.values(ctx.bot.entities)
      .filter((entity) => entity.name === 'sheep')
      .filter((entity) => entity.position.distanceTo(here) <= SEARCH_RADIUS)
      .sort((left, right) => left.position.distanceTo(here) - right.position.distanceTo(here))[0] ?? null
  )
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
  let attempts = 0
  while (countItems(ctx.bot, woolPattern()) - before < args.count && attempts < MAX_SHEEP_ATTEMPTS) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'shear cancelled', took())
    const sheep = nearestSheep(ctx)
    if (!sheep) break
    await shearOne(ctx, sheep)
    attempts += 1
  }
  const wool = countItems(ctx.bot, woolPattern()) - before
  return wool >= args.count
    ? succeeded({ sheared: attempts, wool }, took())
    : failed('TARGET_GONE', `Sheared ${wool} of ${args.count} wool`, took())
}
