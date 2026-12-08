// hunt: approach a passive animal and kill it for food. The animal-lover persona hook returns
// REFUSED before any movement, so the refusal is visible to the commander.
import type { Bot } from 'mineflayer'
import pathfinderPkg from 'mineflayer-pathfinder'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { withTimeout } from '../../../runtime/index.js'
import { noteBodyIssue, type BodyContext } from '../../context.js'
import { foodDrops, type FoodAnimal } from './animals.js'
import { huntingRefused } from './hooks.js'

const { goals } = pathfinderPkg

const SEARCH_RADIUS = 32
const ATTACK_RANGE = 3.5
const ATTACK_INTERVAL_MS = 650
const KILL_TIMEOUT_MS = 30_000
const COLLECT_TIMEOUT_MS = 5_000
const COLLECT_WAIT_MS = 500
/** How long to look for the first animal: one that just spawned is not in the entity list yet. */
const SIGHT_WAIT_MS = 3_000
const SIGHT_POLL_MS = 250

type Entity = Bot['entity']

export interface HuntArgs {
  readonly animal: FoodAnimal
  readonly count: number
}

export interface HuntOut {
  readonly killed: number
  readonly drops: readonly string[]
}

function nearestAnimal(ctx: BodyContext, animal: FoodAnimal): Entity | null {
  const here = ctx.bot.entity.position
  return (
    Object.values(ctx.bot.entities)
      .filter((entity) => entity.name === animal)
      .filter((entity) => entity.position.distanceTo(here) <= SEARCH_RADIUS)
      .sort((left, right) => left.position.distanceTo(here) - right.position.distanceTo(here))[0] ?? null
  )
}

async function attackOnce(ctx: BodyContext, target: Entity): Promise<void> {
  try {
    await ctx.bot.lookAt(target.position.offset(0, 1, 0), true)
    ctx.bot.attack(target)
  } catch (err) {
    noteBodyIssue(ctx, 'hunt.attack', err)
  }
}

async function killAnimal(ctx: BodyContext, target: Entity): Promise<boolean> {
  const deadline = ctx.clock.now() + KILL_TIMEOUT_MS
  ctx.bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true)
  try {
    while (ctx.clock.now() < deadline) {
      if (ctx.signal?.aborted) return false
      const live = ctx.bot.entities[target.id]
      if (!live) return true
      if (live.position.distanceTo(ctx.bot.entity.position) <= ATTACK_RANGE) {
        await attackOnce(ctx, live)
      }
      await ctx.clock.sleep(ATTACK_INTERVAL_MS)
    }
    return !ctx.bot.entities[target.id]
  } finally {
    ctx.bot.pathfinder.setGoal(null)
  }
}

async function collectDrops(ctx: BodyContext, position: { x: number; y: number; z: number }): Promise<void> {
  try {
    await withTimeout(
      ctx.bot.pathfinder.goto(
        new goals.GoalBlock(Math.floor(position.x), Math.floor(position.y), Math.floor(position.z)),
      ),
      COLLECT_TIMEOUT_MS,
      'hunt collect',
    )
    await ctx.clock.sleep(COLLECT_WAIT_MS)
  } catch (err) {
    noteBodyIssue(ctx, 'hunt.collect', err)
  }
}

/** The nearest animal, waiting briefly for one to come into view; null when none does. */
async function sightAnimal(ctx: BodyContext, animal: FoodAnimal): Promise<Entity | null> {
  const deadline = ctx.clock.now() + SIGHT_WAIT_MS
  for (;;) {
    const target = nearestAnimal(ctx, animal)
    if (target || ctx.clock.now() >= deadline || ctx.signal?.aborted) return target
    await ctx.clock.sleep(SIGHT_POLL_MS)
  }
}

/** Kills up to `count` of `animal` and walks over the drops. */
export async function hunt(ctx: BodyContext, args: HuntArgs): Promise<SkillResult<HuntOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  if (huntingRefused(ctx)) {
    return failed('REFUSED', `This worker will not hunt ${args.animal}s`, 0)
  }
  let killed = 0
  while (killed < args.count) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'hunt cancelled', took())
    const target = killed === 0 ? await sightAnimal(ctx, args.animal) : nearestAnimal(ctx, args.animal)
    if (!target) break
    if (!(await killAnimal(ctx, target))) break
    killed += 1
    await collectDrops(ctx, target.position)
  }
  const drops = foodDrops(args.animal)
  return killed >= args.count
    ? succeeded({ killed, drops }, took())
    : failed('TARGET_GONE', `Killed ${killed} of ${args.count} ${args.animal}`, took())
}
