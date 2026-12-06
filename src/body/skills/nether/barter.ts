import pathfinder from 'mineflayer-pathfinder'
import { z } from 'zod'
import {
  failed,
  succeeded,
  type Missing,
  type SkillResult,
  type SkillSpec,
} from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { observeBarter } from './barter-observation.js'

const ArgsSchema = z.object({ piglinId: z.number().int().positive() })
const TRADE_RANGE = 3
const CURSOR_REACH = 3.5
const INTERACT_HEIGHT = 1
const PICKUP_PATH_RANGES = [1, 0] as const
const DROP_SETTLE_MS = 750
const PICKUP_PATH_MS = 2_500
const PAYMENT_WINDOW_MS = 2_000
const DEADLINE_MS = 16_000
const POLL_MS = 50
const PICKUP_SETTLE_MS = 500
const MS_PER_SECOND = 1_000
const GOLD_INGOT = 'gold_ingot'
const ARMOUR = [
  ['head', 'golden_helmet'],
  ['torso', 'golden_chestplate'],
  ['legs', 'golden_leggings'],
  ['feet', 'golden_boots'],
] as const
const MISSING_GOLD = { need: GOLD_INGOT, count: 1 }
const MISSING_ARMOUR = { need: 'equipped golden armour' }
const MISSING_ADULT = { need: 'nearby adult piglin' }

type Args = z.infer<typeof ArgsSchema>
type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type Entity = Bot['entity']
type Observation = ReturnType<typeof observeBarter>
interface Receipt {
  readonly spent: 1
  readonly items: Readonly<Record<string, number>>
}

function nearbyAdult(bot: Bot, { piglinId }: Args): Entity | undefined {
  const entity = bot.entities[piglinId]
  if (!entity?.isValid || entity.name !== 'piglin') return
  const flagIndex = bot.registry.entitiesByName.piglin?.metadataKeys?.indexOf('baby')
  if (flagIndex === undefined || flagIndex < 0) return
  const baby: unknown = entity.metadata[flagIndex]
  // The protocol can omit a metadata value that is at its default (adult).
  if (baby !== undefined && baby !== false) return
  if (entity.position.distanceTo(bot.entity.position) <= TRADE_RANGE) return entity
}

function canSeePiglin(bot: Bot, piglin: Entity): boolean {
  if (bot.entityAtCursor(CURSOR_REACH)?.id !== piglin.id) return false
  // Mineflayer can skip its block ray when pitch or yaw is zero.
  // Mineflayer assigns eyeHeight to spawned players, but prismarine-entity's type omits it.
  const eyeHeight: unknown = Reflect.get(bot.entity, 'eyeHeight')
  if (typeof eyeHeight !== 'number') return false
  const eye = bot.entity.position.offset(0, eyeHeight, 0)
  const aim = piglin.position.offset(0, INTERACT_HEIGHT, 0).minus(eye)
  const range = aim.norm()
  return range === 0 || !bot.world.raycast(eye, aim.unit(), range)
}

function wearingGold(bot: Bot): boolean {
  return ARMOUR.some(
    ([destination, item]) => bot.inventory.slots[bot.getEquipmentDestSlot(destination)]?.name === item,
  )
}

function goldCount(bot: Bot): number {
  return bot.inventory.items().reduce((count, item) => count + (item.name === GOLD_INGOT ? item.count : 0), 0)
}

function roomForReturn(bot: Bot): boolean {
  // Spending the final ingot also frees a slot for the unknown barter result.
  return (
    bot.inventory.emptySlotCount() > 0 ||
    bot.inventory.items().some((i) => i.name === GOLD_INGOT && i.count === 1)
  )
}

function preconditions({ bot }: Ctx, args: Args): readonly Missing[] {
  const missing: Missing[] = []
  if (!nearbyAdult(bot, args)) missing.push(MISSING_ADULT)
  if (!wearingGold(bot)) missing.push(MISSING_ARMOUR)
  if (goldCount(bot) === 0) missing.push(MISSING_GOLD)
  if (!roomForReturn(bot)) missing.push({ need: 'inventory space for barter loot' })
  return missing
}

async function abortable<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  let onAbort: () => void = () => undefined
  const abort = new Promise<never>((_, reject) => {
    onAbort = () => {
      const reason: unknown = signal.reason
      reject(reason instanceof Error ? reason : new Error('Barter interrupted', { cause: reason }))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([start(), abort])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

async function waitForPayment(ctx: Ctx, before: number, signal: AbortSignal): Promise<boolean> {
  const deadline = ctx.clock.now() + PAYMENT_WINDOW_MS
  while (ctx.clock.now() < deadline) {
    const spent = before - goldCount(ctx.bot)
    if (spent !== 0) return spent === 1
    await abortable(signal, () => ctx.clock.sleep(POLL_MS))
  }
  return false
}

async function reachDrop(ctx: Ctx, drop: Entity, range: number, signal: AbortSignal): Promise<string | null> {
  const { x, y, z } = drop.position
  const goal = new pathfinder.goals.GoalNear(x, y, z, range)
  // The installed pathfinder exposes this getter, although its declaration omits it.
  const finder = ctx.bot.pathfinder as Bot['pathfinder'] & { readonly goal: typeof goal | null }
  const deadline = new AbortController()
  const timer = setTimeout(() => {
    deadline.abort()
  }, PICKUP_PATH_MS)
  try {
    await abortable(AbortSignal.any([signal, deadline.signal]), () => finder.goto(goal))
    return null
  } catch (error) {
    if (signal.aborted) throw error
    const reason = deadline.signal.aborted ? `Path timed out after ${PICKUP_PATH_MS} ms` : errorMessage(error)
    return `Could not reach barter loot at (${x}, ${y}, ${z}) with range ${range}: ${reason}`
  } finally {
    clearTimeout(timer)
    if (finder.goal === goal) finder.setGoal(null)
  }
}

async function collectReturn(
  ctx: Ctx,
  piglin: Entity,
  observer: Observation,
  signal: AbortSignal,
): Promise<SkillResult<Receipt>> {
  const hasReceipt = () => observer.received.size > 0
  let attempt = 0
  let pathFailure: string | null = null
  while (!hasReceipt()) {
    signal.throwIfAborted()
    const drop = observer.nearestDrop()
    if (!drop) {
      if (pathFailure) return failed('NO_PATH', pathFailure, 0)
      if (!piglin.isValid) return failed('TARGET_GONE', 'Piglin left before dropping a return', 0)
      await abortable(signal, () => ctx.clock.sleep(POLL_MS))
      continue
    }
    const range = PICKUP_PATH_RANGES[attempt]
    if (range === undefined) {
      if (pathFailure) return failed('NO_PATH', pathFailure, 0)
      return failed('TIMEOUT', `No pickup observed for barter loot at ${drop.position.toString()}`, 0)
    }
    // The drop spawns above the ground and may land in a different block or be picked up automatically.
    await abortable(signal, () => ctx.clock.sleep(DROP_SETTLE_MS))
    if (hasReceipt()) break
    const settled = observer.nearestDrop()
    if (!settled) continue
    pathFailure = await reachDrop(ctx, settled, range, signal)
    attempt += 1
    // A pickup packet can arrive while the pathfinder is finishing.
    if (hasReceipt()) break
    await abortable(signal, () => ctx.clock.sleep(PICKUP_SETTLE_MS))
  }
  return succeeded({ spent: 1, items: Object.freeze(Object.fromEntries(observer.received)) }, 0)
}

async function trade(ctx: Ctx, args: Args, signal: AbortSignal): Promise<SkillResult<Receipt>> {
  const { bot } = ctx
  const piglin = nearbyAdult(bot, args)
  if (!piglin) return failed('TARGET_GONE', 'No nearby adult piglin with that ID', 0)
  if (!wearingGold(bot)) return failed('DANGER', 'The bot needs equipped golden armour', 0)
  const gold = bot.inventory.items().find((i) => i.name === GOLD_INGOT)
  if (!gold) return failed('NO_MATERIAL', 'No gold ingot available', 0)
  if (!roomForReturn(bot)) return failed('INVENTORY_FULL', 'No room for the barter result', 0)

  await abortable(signal, () => bot.equip(gold, 'hand'))
  if (bot.heldItem?.name !== GOLD_INGOT) return failed('NO_MATERIAL', 'Gold ingot is not held', 0)
  await abortable(signal, () => bot.lookAt(piglin.position.offset(0, INTERACT_HEIGHT, 0), true))
  if (nearbyAdult(bot, args) !== piglin) return failed('TARGET_GONE', 'Piglin left interaction range', 0)
  if (!canSeePiglin(bot, piglin)) {
    return failed('NO_PATH', 'Piglin is obscured', 0)
  }
  const before = goldCount(bot)
  const observer = observeBarter(bot, piglin, ctx.clock)
  try {
    await abortable(signal, () => bot.activateEntity(piglin))
    if (!(await waitForPayment(ctx, before, signal)))
      return failed('TIMEOUT', 'Piglin did not accept one ingot', 0)
    observer.confirmPayment()
    return await collectReturn(ctx, piglin, observer, signal)
  } finally {
    observer.close()
  }
}

/** Performs one gold-ingot barter with the requested adult piglin. */
export const barter: SkillSpec<Ctx, Args, Receipt> = {
  name: 'barter',
  description: 'Offer a gold ingot to a nearby adult piglin and collect returned items.',
  args: ArgsSchema,
  preconditions,
  estimate: () => ({ seconds: DEADLINE_MS / MS_PER_SECOND }),
  async run(ctx, args, signal) {
    const started = ctx.clock.now()
    const elapsed = () => ctx.clock.now() - started
    const deadline = new AbortController()
    const timer = setTimeout(() => {
      deadline.abort()
    }, DEADLINE_MS)
    try {
      signal.throwIfAborted()
      const result = await trade(ctx, args, AbortSignal.any([signal, deadline.signal]))
      return { ...result, took: elapsed() }
    } catch (error) {
      if (signal.aborted) return failed('CANCELLED', 'Barter cancelled', elapsed())
      if (deadline.signal.aborted) return failed('TIMEOUT', 'Timed out waiting for barter loot', elapsed())
      return failed('INTERNAL', errorMessage(error), elapsed())
    } finally {
      clearTimeout(timer)
    }
  },
}
