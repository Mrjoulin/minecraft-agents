// breed: feed two animals their breeding food and let the game produce a baby.
import type { Bot } from 'mineflayer'
import pathfinderPkg from 'mineflayer-pathfinder'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { noteBodyIssue, type BodyContext } from '../../context.js'
import { BREED_FOOD, type FoodAnimal } from './animals.js'

const { goals } = pathfinderPkg

const SEARCH_RADIUS = 24
const FEED_RANGE = 3
const FEED_WAIT_MS = 600

type Entity = Bot['entity']

export interface BreedArgs {
  readonly animal: FoodAnimal
}

export interface BreedOut {
  readonly fed: number
}

function animalsNear(ctx: BodyContext, animal: FoodAnimal): Entity[] {
  const here = ctx.bot.entity.position
  return Object.values(ctx.bot.entities)
    .filter((entity) => entity.name === animal)
    .filter((entity) => entity.position.distanceTo(here) <= SEARCH_RADIUS)
    .sort((left, right) => left.position.distanceTo(here) - right.position.distanceTo(here))
}

async function feed(ctx: BodyContext, animal: Entity): Promise<boolean> {
  ctx.bot.pathfinder.setGoal(new goals.GoalFollow(animal, 2), true)
  try {
    const deadline = ctx.clock.now() + 15_000
    while (ctx.clock.now() < deadline) {
      if (!ctx.bot.entities[animal.id]) return false
      if (animal.position.distanceTo(ctx.bot.entity.position) <= FEED_RANGE) {
        await ctx.bot.lookAt(animal.position.offset(0, 1, 0), true)
        await ctx.bot.activateEntity(animal)
        await ctx.clock.sleep(FEED_WAIT_MS)
        return true
      }
      await ctx.clock.sleep(250)
    }
    return false
  } catch (err) {
    noteBodyIssue(ctx, 'breed.feed', err)
    return false
  } finally {
    ctx.bot.pathfinder.setGoal(null)
  }
}

/** Feeds two nearby animals of one species; the server creates a baby if both are adults. */
export async function breed(ctx: BodyContext, args: BreedArgs): Promise<SkillResult<BreedOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  if (ctx.signal?.aborted) return failed('CANCELLED', 'breed cancelled', 0)
  const food = ctx.bot.inventory.items().find((item) => BREED_FOOD[args.animal].includes(item.name))
  if (!food) return failed('NO_MATERIAL', `Need ${BREED_FOOD[args.animal].join(' or ')}`, 0)
  const animals = animalsNear(ctx, args.animal)
  if (animals.length < 2) return failed('TARGET_GONE', `Need two ${args.animal}s nearby`, took())
  try {
    await ctx.bot.equip(food, 'hand')
  } catch (err) {
    noteBodyIssue(ctx, 'breed.equip', err)
    return failed('NO_TOOL', `Could not equip ${food.name}`, took())
  }
  let fed = 0
  for (const animal of animals.slice(0, 2)) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'breed cancelled', took())
    if (await feed(ctx, animal)) fed += 1
  }
  return fed >= 2
    ? succeeded({ fed }, took())
    : failed('TARGET_GONE', `Only fed ${fed} of 2 ${args.animal}s`, took())
}
