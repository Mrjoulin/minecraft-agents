import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { withTimeout } from '../../../runtime/index.js'
import { noteBodyIssue, type BodyContext } from '../../context.js'
import {
  equipItem,
  inventoryFailure,
  inventoryIsBusy,
  INVENTORY_SWAP_TIMEOUT_MS,
  NO_ARGS,
  type SurvivalBot,
  type SurvivalItem,
} from './inventory.js'

const MAX_HUNGER = 20
const CONSUME_TIMEOUT_MS = 3000
// These registry foods can inflict poison, hunger, random effects or involuntary teleportation.
const UNSAFE_FOODS = new Set([
  'chicken',
  'chorus_fruit',
  'ominous_bottle',
  'poisonous_potato',
  'pufferfish',
  'rotten_flesh',
  'spider_eye',
  'suspicious_stew',
])

interface FoodChoice {
  readonly item: SurvivalItem
  readonly hunger: number
  readonly saturation: number
  readonly waste: number
}

function scoreFood(bot: SurvivalBot, item: SurvivalItem): FoodChoice | undefined {
  // The registry food entries and inventory item IDs differ in this Minecraft version.
  const food = bot.registry.foodsByName[item.name]
  if (!food || food.foodPoints <= 0 || UNSAFE_FOODS.has(item.name)) return undefined
  const hunger = Math.min(MAX_HUNGER - bot.food, food.foodPoints)
  const saturation = Math.min(bot.food + hunger - bot.foodSaturation, food.saturation)
  return { item, hunger, saturation, waste: food.foodPoints - hunger }
}

function betterFood(first: FoodChoice, second: FoodChoice): boolean {
  return (
    (first.hunger - second.hunger || first.saturation - second.saturation || second.waste - first.waste) > 0
  )
}

function selectFood(bot: SurvivalBot): SurvivalItem | undefined {
  let best: FoodChoice | undefined
  for (const item of bot.inventory.items()) {
    const choice = scoreFood(bot, item)
    if (choice && (!best || betterFood(choice, best))) best = choice
  }
  return best?.item
}

/** Indicates whether the bot can eat an appropriate food with its current inventory. */
export function isMealAvailable({ bot }: BodyContext): boolean {
  return bot.food < MAX_HUNGER && !inventoryIsBusy(bot) && selectFood(bot) !== undefined
}

async function consumeFood(ctx: BodyContext, signal: AbortSignal): Promise<void> {
  const listener = new AbortController()
  const interruption = new Promise<void>((resolve) => {
    signal.addEventListener(
      'abort',
      () => {
        resolve()
      },
      { once: true, signal: listener.signal },
    )
  })
  try {
    await withTimeout(Promise.race([ctx.bot.consume(), interruption]), CONSUME_TIMEOUT_MS, 'Eat')
    signal.throwIfAborted()
  } catch (err) {
    try {
      ctx.bot.deactivateItem()
    } catch (cleanupError) {
      noteBodyIssue(ctx, 'eat.deactivateItem', cleanupError)
    }
    throw err
  } finally {
    listener.abort()
  }
}

type EatOutcome = { readonly ate: string | null }

const eat: SkillSpec<BodyContext, Record<string, never>, EatOutcome> = {
  name: 'eat',
  description: 'Eat one suitable food item from your inventory when hungry.',
  args: NO_ARGS,
  preconditions: ({ bot }) => (bot.food < MAX_HUNGER && !selectFood(bot) ? [{ need: 'food' }] : []),
  estimate: () => ({ seconds: (INVENTORY_SWAP_TIMEOUT_MS + CONSUME_TIMEOUT_MS) / 1000 }),
  async run(ctx, _args, signal) {
    const { bot, clock } = ctx
    const started = clock.now()
    const took = () => clock.now() - started
    try {
      signal.throwIfAborted()
      if (bot.food >= MAX_HUNGER) return succeeded({ ate: null }, took())
      if (inventoryIsBusy(bot)) return failed('INTERNAL', 'Player inventory is busy', took())
      const food = selectFood(bot)
      if (!food) return failed('NO_MATERIAL', 'No suitable food is available', took())
      if (food !== bot.heldItem) await equipItem(bot, food, 'hand')
      signal.throwIfAborted()
      if (bot.food >= MAX_HUNGER) return succeeded({ ate: null }, took())
      if (bot.heldItem?.name !== food.name)
        return failed('TARGET_GONE', 'Selected food is no longer held', took())
      await consumeFood(ctx, signal)
      return succeeded({ ate: food.name }, took())
    } catch (err) {
      return inventoryFailure(err, signal, took())
    }
  },
}

/** One bounded meal using the body's inventory and active item controls. */
export const eatSkill = Object.freeze(eat)
