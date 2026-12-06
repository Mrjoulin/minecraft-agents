import { z } from 'zod'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage, withTimeout } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'

const MELEE_RANGE_BLOCKS = 3
const SWING_GAP_MS = 700
const AIM_TIMEOUT_MS = 1_000
const FIGHT_TIMEOUT_MS = 12_000
const MS_PER_SECOND = 1_000

const FightArgsSchema = z.object({ id: z.number().int().nonnegative() })
type FightArgs = z.infer<typeof FightArgsSchema>
type Bot = BodyContext['bot']
type Entity = Bot['entity']

interface FightResult {
  readonly swings: number
}

function hasSword(bot: Bot): boolean {
  return bot.heldItem?.name.endsWith('_sword') ?? false
}

function hasShield(bot: Bot): boolean {
  return bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')]?.name === 'shield'
}

async function waitWhileActive<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let cancel: () => void = () => undefined
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => {
      reject(new Error('Fight cancelled'))
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    return await Promise.race([start(), stopped])
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

async function recoverFromSwing(ctx: BodyContext, ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const shield = hasShield(ctx.bot)
  try {
    if (shield) ctx.bot.activateItem(true)
    await waitWhileActive(() => ctx.clock.sleep(ms), signal)
  } finally {
    if (shield) ctx.bot.deactivateItem()
  }
}

function targetState(bot: Bot, target: Entity): 'TARGET_GONE' | 'NO_PATH' | null {
  if (!target.isValid || bot.entities[target.id] !== target) return 'TARGET_GONE'
  if (bot.entity.position.distanceTo(target.position) > MELEE_RANGE_BLOCKS) return 'NO_PATH'
  return null
}

async function runFight(ctx: BodyContext, { id }: FightArgs, signal: AbortSignal) {
  const started = ctx.clock.now()
  const elapsed = () => ctx.clock.now() - started
  const cancelled = () => signal.aborted
  if (cancelled()) return failed('CANCELLED', 'Fight cancelled', elapsed())
  const target = ctx.bot.entities[id]
  if (!target?.isValid) return failed('TARGET_GONE', 'Target is out of view', elapsed())
  if (!hasSword(ctx.bot)) return failed('NO_TOOL', 'A sword must be equipped', elapsed())

  let killed = false
  const sawDeath = () => killed
  let swings = 0
  const onDeath = (entity: Entity) => {
    if (entity === target) killed = true
  }
  ctx.bot.on('entityDead', onDeath)
  try {
    while (elapsed() < FIGHT_TIMEOUT_MS && !sawDeath()) {
      signal.throwIfAborted()
      const state = targetState(ctx.bot, target)
      if (state) return failed(state, 'Target is no longer in melee range', elapsed())
      await waitWhileActive(
        () =>
          withTimeout(
            ctx.bot.lookAt(target.position.offset(0, target.height / 2, 0)),
            AIM_TIMEOUT_MS,
            'aim sword',
          ),
        signal,
      )
      signal.throwIfAborted()
      if (sawDeath() || elapsed() >= FIGHT_TIMEOUT_MS) break
      const aimed = targetState(ctx.bot, target)
      if (aimed) return failed(aimed, 'Target is no longer in melee range', elapsed())
      ctx.bot.attack(target)
      swings += 1
      if (!sawDeath())
        await recoverFromSwing(ctx, Math.min(SWING_GAP_MS, FIGHT_TIMEOUT_MS - elapsed()), signal)
    }
    return sawDeath() ? succeeded({ swings }, elapsed()) : failed('TIMEOUT', 'Fight timed out', elapsed())
  } catch (error) {
    return cancelled()
      ? failed('CANCELLED', 'Fight cancelled', elapsed())
      : failed('INTERNAL', errorMessage(error), elapsed())
  } finally {
    ctx.bot.off('entityDead', onDeath)
  }
}

/** Fights a visible target already in reach, using the equipped sword and optional shield. */
export const fight: SkillSpec<BodyContext, FightArgs, FightResult> = {
  name: 'fight',
  description: 'Attack a nearby entity with the equipped sword',
  args: FightArgsSchema,
  preconditions: (ctx) => (hasSword(ctx.bot) ? [] : [{ need: 'sword' }]),
  estimate: () => ({ seconds: FIGHT_TIMEOUT_MS / MS_PER_SECOND }),
  run: runFight,
}
