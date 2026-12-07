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
import { netherMovements, unsafeNetherFooting } from './nether-movement.js'

const ArgsSchema = z.object({ piglinId: z.number().int().positive() })
const TRADE_RANGE = 3
const MAX_APPROACH_DISTANCE = 24
const APPROACH_RANGE = 1
const APPROACH_TIMEOUT_MS = 6_000
// Moving armour may take three bounded Mineflayer inventory clicks.
const ARMOUR_SWAP_BUDGET_MS = 15_000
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
const MISSING_ARMOUR = { need: 'golden armour' }
const MISSING_ADULT = { need: 'adult piglin within local approach range' }

type Args = z.infer<typeof ArgsSchema>
type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type Entity = Bot['entity']
type Observation = ReturnType<typeof observeBarter>
type TradeFailure = SkillResult<never>
interface Receipt {
  readonly spent: 1
  readonly items: Readonly<Record<string, number>>
}

function selectedAdult(bot: Bot, { piglinId }: Args): Entity | undefined {
  const entity = bot.entities[piglinId]
  if (!entity?.isValid || entity.name !== 'piglin') return
  const flagIndex = bot.registry.entitiesByName.piglin?.metadataKeys?.indexOf('baby')
  if (flagIndex === undefined || flagIndex < 0) return
  const baby: unknown = entity.metadata[flagIndex]
  // The protocol can omit a metadata value that is at its default (adult).
  if (baby !== undefined && baby !== false) return
  if (distanceTo(bot, entity) <= MAX_APPROACH_DISTANCE) return entity
}

function distanceTo(bot: Bot, piglin: Entity): number {
  return bot.entity.position.distanceTo(piglin.position)
}

function hasSightline(bot: Bot, piglin: Entity): boolean {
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

function carriedGoldArmour(bot: Bot) {
  const inventory = bot.inventory.items()
  for (const [destination, name] of ARMOUR) {
    const item = inventory.find((carried) => carried.name === name)
    if (item) return { item, destination }
  }
}

async function readyGoldArmour(bot: Bot, signal: AbortSignal): Promise<TradeFailure | null> {
  if (wearingGold(bot)) return null
  const armour = carriedGoldArmour(bot)
  if (!armour) return failed('DANGER', 'The bot needs golden armour', 0)
  if (bot.currentWindow || bot.inventory.selectedItem || bot.usingHeldItem)
    return failed('DANGER', 'Cannot equip armour while inventory or item use is active', 0)
  signal.throwIfAborted()
  // Wait for the submitted inventory operation to settle before the skill releases ownership.
  await bot.equip(armour.item, armour.destination)
  signal.throwIfAborted()
  return wearingGold(bot) ? null : failed('DANGER', 'Golden armour was not equipped', 0)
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
  if (!selectedAdult(bot, args)) missing.push(MISSING_ADULT)
  if (!wearingGold(bot) && !carriedGoldArmour(bot)) missing.push(MISSING_ARMOUR)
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

function targetIssue(bot: Bot, args: Args, piglin: Entity): TradeFailure | null {
  if (selectedAdult(bot, args) !== piglin) {
    return failed('TARGET_GONE', 'Selected adult piglin left local range or became unavailable', 0)
  }
  if (!wearingGold(bot)) return failed('DANGER', 'The bot needs equipped golden armour', 0)
  return null
}

async function approachPiglin(
  bot: Bot,
  args: Args,
  piglin: Entity,
  signal: AbortSignal,
): Promise<TradeFailure | null> {
  if (!hasSightline(bot, piglin)) return failed('NO_PATH', 'Piglin is obscured', 0)
  if (unsafeNetherFooting(bot)) return failed('DANGER', 'Unsafe footing for piglin approach', 0)
  const finder = bot.pathfinder
  const currentGoal = () => finder.goal
  if (currentGoal()) return failed('NO_PATH', 'Another movement goal is already active', 0)
  const { x, y, z } = piglin.position
  const goal = new pathfinder.goals.GoalNear(x, y, z, APPROACH_RANGE)
  const previous = finder.movements
  const safe = netherMovements(bot)
  const interrupt = new AbortController()
  const state: { issue: TradeFailure | null } = { issue: null }
  const inspect = () => {
    if (interrupt.signal.aborted) return
    state.issue =
      targetIssue(bot, args, piglin) ??
      (unsafeNetherFooting(bot) ? failed('DANGER', 'Unsafe footing during piglin approach', 0) : null)
    if (state.issue) interrupt.abort()
  }
  const timer = setTimeout(() => {
    state.issue = failed('TIMEOUT', 'Piglin approach timed out', 0)
    interrupt.abort()
  }, APPROACH_TIMEOUT_MS)
  try {
    finder.setMovements(safe)
    bot.on('physicsTick', inspect)
    await abortable(AbortSignal.any([signal, interrupt.signal]), () => finder.goto(goal))
    inspect()
    if (state.issue) return state.issue
    return distanceTo(bot, piglin) <= TRADE_RANGE ? null : failed('NO_PATH', 'Piglin remains out of reach', 0)
  } catch (error) {
    if (signal.aborted) throw error
    return state.issue ?? failed('NO_PATH', `Could not approach piglin: ${errorMessage(error)}`, 0)
  } finally {
    clearTimeout(timer)
    bot.removeListener('physicsTick', inspect)
    if (currentGoal() === goal) finder.setGoal(null)
    if (finder.movements === safe) finder.setMovements(previous)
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

async function reachDrop(
  bot: Bot,
  drop: Entity,
  range: number,
  signal: AbortSignal,
): Promise<TradeFailure | null> {
  signal.throwIfAborted()
  const finder = bot.pathfinder
  const currentGoal = () => finder.goal
  if (currentGoal()) return failed('NO_PATH', 'Another movement goal is already active', 0)
  const unsafeFooting = new Error('Unsafe footing for barter loot pickup')
  if (unsafeNetherFooting(bot)) return failed('DANGER', unsafeFooting.message, 0)
  const { x, y, z } = drop.position
  const goal = new pathfinder.goals.GoalNear(x, y, z, range)
  const previous = finder.movements
  const safe = netherMovements(bot)
  const interrupt = new AbortController()
  const inspect = () => {
    if (unsafeNetherFooting(bot)) interrupt.abort(unsafeFooting)
  }
  const timer = setTimeout(() => {
    interrupt.abort(new Error(`Path timed out after ${PICKUP_PATH_MS} ms`))
  }, PICKUP_PATH_MS)
  try {
    finder.setMovements(safe)
    bot.on('physicsTick', inspect)
    await abortable(AbortSignal.any([signal, interrupt.signal]), () => {
      if (currentGoal() || finder.movements !== safe) throw new Error('Movement changed before loot pickup')
      return finder.goto(goal)
    })
    inspect()
    interrupt.signal.throwIfAborted()
    return null
  } catch (error) {
    if (signal.aborted) throw error
    if (error === unsafeFooting) return failed('DANGER', unsafeFooting.message, 0)
    return failed(
      'NO_PATH',
      `Could not reach barter loot at (${x}, ${y}, ${z}) with range ${range}: ${errorMessage(error)}`,
      0,
    )
  } finally {
    clearTimeout(timer)
    bot.removeListener('physicsTick', inspect)
    if (currentGoal() === goal) finder.setGoal(null)
    if (finder.movements === safe) finder.setMovements(previous)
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
  let pathFailure: TradeFailure | null = null
  while (!hasReceipt()) {
    signal.throwIfAborted()
    const drop = observer.nearestDrop()
    if (!drop) {
      if (pathFailure) return pathFailure
      if (!piglin.isValid) return failed('TARGET_GONE', 'Piglin left before dropping a return', 0)
      await abortable(signal, () => ctx.clock.sleep(POLL_MS))
      continue
    }
    const range = PICKUP_PATH_RANGES[attempt]
    if (range === undefined) {
      if (pathFailure) return pathFailure
      return failed('TIMEOUT', `No pickup observed for barter loot at ${drop.position.toString()}`, 0)
    }
    // The drop spawns above the ground and may land in a different block or be picked up automatically.
    await abortable(signal, () => ctx.clock.sleep(DROP_SETTLE_MS))
    if (hasReceipt()) break
    const settled = observer.nearestDrop()
    if (!settled) continue
    pathFailure = await reachDrop(ctx.bot, settled, range, signal)
    attempt += 1
    // A pickup packet can arrive while the pathfinder is finishing.
    if (hasReceipt()) break
    if (pathFailure && !pathFailure.ok && pathFailure.code === 'DANGER') return pathFailure
    await abortable(signal, () => ctx.clock.sleep(PICKUP_SETTLE_MS))
  }
  return succeeded({ spent: 1, items: Object.freeze(Object.fromEntries(observer.received)) }, 0)
}

async function payAndCollect(
  ctx: Ctx,
  args: Args,
  piglin: Entity,
  signal: AbortSignal,
): Promise<SkillResult<Receipt>> {
  const { bot } = ctx
  const gold = bot.inventory.items().find((i) => i.name === GOLD_INGOT)
  if (!gold) return failed('NO_MATERIAL', 'No gold ingot available', 0)
  if (!roomForReturn(bot)) return failed('INVENTORY_FULL', 'No room for the barter result', 0)

  await abortable(signal, () => bot.equip(gold, 'hand'))
  await abortable(signal, () => bot.lookAt(piglin.position.offset(0, INTERACT_HEIGHT, 0), true))
  if (bot.heldItem?.name !== GOLD_INGOT) return failed('NO_MATERIAL', 'Gold ingot is not held', 0)
  const issue = targetIssue(bot, args, piglin)
  if (issue) return issue
  if (distanceTo(bot, piglin) > TRADE_RANGE) return failed('TARGET_GONE', 'Piglin left interaction range', 0)
  if (bot.entityAtCursor(CURSOR_REACH) !== piglin || !hasSightline(bot, piglin)) {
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

async function trade(ctx: Ctx, args: Args, signal: AbortSignal): Promise<SkillResult<Receipt>> {
  const { bot } = ctx
  const piglin = selectedAdult(bot, args)
  if (!piglin) return failed('TARGET_GONE', 'No adult piglin with that ID in local range', 0)
  if (goldCount(bot) === 0) return failed('NO_MATERIAL', 'No gold ingot available', 0)
  if (!roomForReturn(bot)) return failed('INVENTORY_FULL', 'No room for the barter result', 0)
  const armourIssue = await readyGoldArmour(bot, signal)
  if (armourIssue) return armourIssue
  const issue = targetIssue(bot, args, piglin)
  if (issue) return issue
  if (distanceTo(bot, piglin) > TRADE_RANGE) {
    const approachIssue = await approachPiglin(bot, args, piglin, signal)
    if (approachIssue) return approachIssue
  }
  return await payAndCollect(ctx, args, piglin, signal)
}

function barterBudget(bot: Bot, args: Args): number {
  const piglin = selectedAdult(bot, args)
  const approach = piglin && distanceTo(bot, piglin) > TRADE_RANGE
  const needsArmour = !wearingGold(bot) && carriedGoldArmour(bot)
  return DEADLINE_MS + (approach ? APPROACH_TIMEOUT_MS : 0) + (needsArmour ? ARMOUR_SWAP_BUDGET_MS : 0)
}

/** Performs one gold-ingot barter with the requested adult piglin. */
export const barter: SkillSpec<Ctx, Args, Receipt> = {
  name: 'barter',
  description: 'Offer a gold ingot to a nearby adult piglin and collect returned items.',
  args: ArgsSchema,
  preconditions,
  estimate: ({ bot }, args) => ({ seconds: barterBudget(bot, args) / MS_PER_SECOND }),
  async run(ctx, args, signal) {
    const started = ctx.clock.now()
    const elapsed = () => ctx.clock.now() - started
    const deadline = new AbortController()
    const timer = setTimeout(
      () => {
        deadline.abort()
      },
      barterBudget(ctx.bot, args),
    )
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
