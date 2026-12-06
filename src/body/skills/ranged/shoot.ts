import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { z } from 'zod'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage, type Clock } from '../../../runtime/index.js'
import { aimBow } from './aim.js'

const ARROWS = new Set(['arrow', 'spectral_arrow', 'tipped_arrow'])
const DRAW_MS = 1_200
const SHOT_TIMEOUT_MS = 8_000
const MS_PER_SECOND = 1_000

const ShootArgsSchema = z.union([
  z.strictObject({ entityId: z.number().int().nonnegative() }),
  z.strictObject({ position: z.strictObject({ x: z.number(), y: z.number(), z: z.number() }) }),
])

type ShootArgs = z.infer<typeof ShootArgsSchema>
type ShootContext = { readonly bot: Bot; readonly clock: Clock }
type ShootResult = { readonly released: true }

function findBow(bot: Bot) {
  const held = bot.heldItem
  return held?.name === 'bow' ? held : bot.inventory.items().find((item) => item.name === 'bow')
}

function hasArrows(bot: Bot): boolean {
  const offHand = bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')]
  const matches = (item: NonNullable<typeof offHand>) => ARROWS.has(item.name) && item.count > 0
  return (offHand != null && matches(offHand)) || bot.inventory.items().some(matches)
}

function findTarget(bot: Bot, args: ShootArgs) {
  if ('position' in args) {
    const { x, y, z } = args.position
    return { position: new Vec3(x, y, z), velocity: new Vec3(0, 0, 0) }
  }
  const entity = bot.entities[args.entityId]
  if (!entity?.isValid) return undefined
  return {
    position: entity.position.offset(0, entity.height / 2, 0),
    velocity: entity.velocity.clone(),
  }
}

async function untilAborted<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: () => void = () => undefined
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      reject(new Error('Bow operation interrupted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
  })
  try {
    return await Promise.race([operation, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

async function aimAndRelease({ bot, clock }: ShootContext, args: ShootArgs, signal: AbortSignal) {
  const target = findTarget(bot, args)
  if (!target) return failed('TARGET_GONE', 'The target is no longer visible', 0)
  const aim = aimBow(bot, target)
  if (!aim) return failed('NO_PATH', 'No clear bow trajectory to the target', 0)
  await untilAborted(bot.look(aim.yaw, aim.pitch, true), signal)
  signal.throwIfAborted()
  try {
    bot.activateItem()
    await untilAborted(clock.sleep(DRAW_MS), signal)
    signal.throwIfAborted()
    const updated = findTarget(bot, args)
    if (!updated) return failed('TARGET_GONE', 'The target is no longer visible', 0)
    if (!target.position.equals(updated.position) || !target.velocity.equals(updated.velocity)) {
      const reaim = aimBow(bot, updated)
      if (!reaim) return failed('NO_PATH', 'No clear bow trajectory to the target', 0)
      // Wait for this adjustment to reach the server before releasing the already drawn bow.
      await untilAborted(bot.look(reaim.yaw, reaim.pitch, false), signal)
      signal.throwIfAborted()
    }
  } finally {
    bot.deactivateItem()
  }
  return succeeded<ShootResult>({ released: true }, 0)
}

/** Draws and releases one arrow toward a local position or a visible entity. */
export const shootSkill: SkillSpec<ShootContext, ShootArgs, ShootResult> = {
  name: 'shoot',
  description: 'Release one arrow toward a position or a visible entity',
  args: ShootArgsSchema,
  preconditions({ bot }) {
    const missing = []
    if (!findBow(bot)) missing.push({ need: 'bow' })
    if (!hasArrows(bot)) missing.push({ need: 'arrow' })
    return missing
  },
  estimate: () => ({ seconds: SHOT_TIMEOUT_MS / MS_PER_SECOND }),
  async run(ctx, args, signal) {
    const { bot, clock } = ctx
    const started = clock.now()
    const elapsed = () => Math.max(0, clock.now() - started)
    if (signal.aborted) return failed('CANCELLED', 'Bow shot cancelled', elapsed())
    const bow = findBow(bot)
    if (!bow) return failed('NO_TOOL', 'A bow is required', elapsed())
    if (!hasArrows(bot)) return failed('NO_MATERIAL', 'An arrow is required', elapsed())
    if (!findTarget(bot, args)) return failed('TARGET_GONE', 'The target is no longer visible', elapsed())

    const timer = new AbortController()
    const deadline = setTimeout(() => {
      timer.abort()
    }, SHOT_TIMEOUT_MS)
    const shotSignal = AbortSignal.any([signal, timer.signal])
    try {
      if (bot.heldItem !== bow) await untilAborted(bot.equip(bow, 'hand'), shotSignal)
      shotSignal.throwIfAborted()
      const result = await aimAndRelease(ctx, args, shotSignal)
      return { ...result, took: elapsed() }
    } catch (error) {
      if (timer.signal.aborted) return failed('TIMEOUT', 'Bow shot timed out', elapsed())
      if (shotSignal.aborted) return failed('CANCELLED', 'Bow shot cancelled', elapsed())
      return failed('INTERNAL', errorMessage(error), elapsed())
    } finally {
      clearTimeout(deadline)
    }
  },
}
