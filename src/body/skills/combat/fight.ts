import { z } from 'zod'
import {
  failed,
  succeeded,
  type FailureCode,
  type SkillResult,
  type SkillSpec,
} from '../../../contracts/index.js'
import { errorMessage, withTimeout } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { meleeTargetState, pursue, terrainIssue, waitWhileActive } from './pursuit.js'

const SWING_GAP_MS = 700
const AIM_TIMEOUT_MS = 1_000
const FIGHT_TIMEOUT_MS = 12_000
const GUARDED_WAIT_MS = 2_500
const CONTACT_POLL_MS = 100
const MS_PER_SECOND = 1_000
const SWORD_SUFFIX = '_sword'
const MOVEMENT_INPUTS = ['forward', 'back', 'left', 'right', 'jump'] as const

const FightArgsSchema = z.object({ id: z.number().int().nonnegative() })
type FightArgs = z.infer<typeof FightArgsSchema>
type Bot = BodyContext['bot']
type Entity = Bot['entity']
type StrikeContext = Pick<BodyContext, 'bot' | 'clock'>
type StrikeRelease = { readonly released: true }
type StrikeIssue = { readonly code: FailureCode; readonly detail: string }

interface FightResult {
  readonly swings: number
}

function hasSword(bot: Bot): boolean {
  return bot.heldItem?.name.endsWith(SWORD_SUFFIX) ?? false
}

function selectHotbarSword(bot: Bot): boolean {
  if (hasSword(bot)) return true
  const { hotbarStart, inventoryEnd, slots } = bot.inventory
  const slot = slots.slice(hotbarStart, inventoryEnd).findIndex((item) => item?.name.endsWith(SWORD_SUFFIX))
  if (slot < 0) return false
  bot.setQuickBarSlot(slot)
  return hasSword(bot)
}

/** Checks the observed off-hand slot for an equipped shield. */
export function hasShield(bot: Bot): boolean {
  return bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')]?.name === 'shield'
}

/** Recovers from a stationary swing, guarding until the cooldown or loss of the selected target. */
export async function recoverFromSwing(
  ctx: StrikeContext,
  ms: number,
  signal: AbortSignal,
  targetEnded: AbortSignal,
): Promise<void> {
  signal.throwIfAborted()
  if (targetEnded.aborted) return
  const shield = hasShield(ctx.bot)
  const recovery = AbortSignal.any([signal, targetEnded])
  try {
    if (shield) ctx.bot.activateItem(true)
    await waitWhileActive(() => ctx.clock.sleep(ms), recovery).catch((error: unknown) => {
      if (signal.aborted || !targetEnded.aborted) throw error
    })
  } finally {
    if (shield) ctx.bot.deactivateItem()
  }
}

function aimPoint(target: Entity) {
  return target.position.offset(0, target.height / 2, 0)
}

async function aimSword({ bot }: StrikeContext, target: Entity, signal: AbortSignal): Promise<void> {
  await waitWhileActive(
    () => withTimeout(bot.lookAt(aimPoint(target), true), AIM_TIMEOUT_MS, 'aim sword'),
    signal,
  )
}

function strikeIssue(bot: Bot, target: Entity, canStrike: () => boolean): StrikeIssue | undefined {
  const targetState = meleeTargetState(bot, target)
  if (targetState === 'TARGET_GONE')
    return { code: targetState, detail: 'Selected target is no longer visible' }
  if (targetState === 'NO_PATH')
    return { code: targetState, detail: 'Selected target is outside melee reach' }
  const grounded = bot.entity.onGround && terrainIssue(bot, bot.entity.position) === null
  const stationary =
    bot.pathfinder.goal === null && MOVEMENT_INPUTS.every((input) => !bot.getControlState(input))
  if (!grounded || !stationary || !canStrike())
    return { code: 'DANGER', detail: 'Stationary strike requires verified footing and stance' }
  if (bot.usingHeldItem) return { code: 'DANGER', detail: 'Another item is already in use' }
}

function clearStrikeLine(bot: Bot, target: Entity): boolean {
  const { entity } = bot
  const eyeHeight =
    'eyeHeight' in entity && typeof entity.eyeHeight === 'number' ? entity.eyeHeight : entity.height
  const eye = entity.position.offset(0, eyeHeight, 0)
  const offset = aimPoint(target).minus(eye)
  const length = offset.norm()
  if (!Number.isFinite(length)) return false
  return length === 0 || bot.world.raycast(eye, offset.scaled(1 / length), length) === null
}

/** Releases one stationary sword swing. The caller owns stance policy and recovery. */
export async function strikeOnce(
  ctx: StrikeContext,
  target: Entity,
  signal: AbortSignal,
  canStrike: () => boolean,
): Promise<SkillResult<StrikeRelease>> {
  const { bot, clock } = ctx
  const started = clock.now()
  const elapsed = () => clock.now() - started
  try {
    signal.throwIfAborted()
    const before = strikeIssue(bot, target, canStrike)
    if (before) return failed(before.code, before.detail, elapsed())
    signal.throwIfAborted()
    if (!selectHotbarSword(bot)) return failed('NO_TOOL', 'A sword is required in the hotbar', elapsed())
    await aimSword(ctx, target, signal)
    signal.throwIfAborted()
    const after = strikeIssue(bot, target, canStrike)
    if (after) return failed(after.code, after.detail, elapsed())
    if (!hasSword(bot)) return failed('NO_TOOL', 'A sword must be equipped', elapsed())
    if (!clearStrikeLine(bot, target))
      return failed('NO_PATH', 'A block occludes the selected target', elapsed())
    signal.throwIfAborted()
    bot.attack(target)
    return succeeded({ released: true }, elapsed())
  } catch (error) {
    if (signal.aborted) return failed('CANCELLED', 'Stationary strike cancelled', elapsed())
    const detail = errorMessage(error)
    return failed(detail.startsWith('aim sword timed out') ? 'TIMEOUT' : 'INTERNAL', detail, elapsed())
  }
}

function canGuard(bot: Bot): boolean {
  return hasShield(bot) && bot.pathfinder.goal === null && terrainIssue(bot, bot.entity.position) === null
}

async function watchContact(
  { bot, clock }: BodyContext,
  target: Entity,
  deadline: number,
  signal: AbortSignal,
) {
  while (clock.now() < deadline) {
    signal.throwIfAborted()
    if (!canGuard(bot)) return 'DANGER' as const
    const state = meleeTargetState(bot, target)
    if (state !== 'NO_PATH') return state
    await waitWhileActive(() => clock.sleep(Math.min(CONTACT_POLL_MS, deadline - clock.now())), signal)
  }
  return 'DANGER' as const
}

async function guardForContact(ctx: BodyContext, target: Entity, remainingMs: number, signal: AbortSignal) {
  const { bot, clock } = ctx
  const duration = Math.min(remainingMs, GUARDED_WAIT_MS)
  if (duration <= 0 || !canGuard(bot)) return 'DANGER' as const
  const timeout = AbortSignal.timeout(duration)
  const guard = AbortSignal.any([signal, timeout])
  const deadline = clock.now() + duration
  try {
    await aimSword(ctx, target, guard)
    if (!canGuard(bot)) return 'DANGER' as const
    try {
      bot.activateItem(true)
      return await watchContact(ctx, target, deadline, guard)
    } finally {
      bot.deactivateItem()
    }
  } catch (error) {
    if (!signal.aborted && timeout.aborted) return 'DANGER' as const
    throw error
  }
}

async function approachForStrike(ctx: BodyContext, target: Entity, deadline: number, signal: AbortSignal) {
  const hazardousTarget = terrainIssue(ctx.bot, target.position) === 'DANGER'
  if (hazardousTarget && canGuard(ctx.bot)) {
    const guarded = await guardForContact(ctx, target, deadline - ctx.clock.now(), signal)
    if (guarded !== 'DANGER') return guarded
  }
  // The pursuit can stop at dry footing within reach even if the target stays in the hazard.
  const issue = await pursue(ctx, target, deadline - ctx.clock.now(), signal)
  return hazardousTarget && issue === 'NO_PATH' ? 'DANGER' : issue
}

async function runFight(ctx: BodyContext, { id }: FightArgs, signal: AbortSignal) {
  const started = ctx.clock.now()
  const elapsed = () => ctx.clock.now() - started
  const cancelled = () => signal.aborted
  if (cancelled()) return failed('CANCELLED', 'Fight cancelled', elapsed())
  const target = ctx.bot.entities[id]
  if (!target?.isValid) return failed('TARGET_GONE', 'Target is out of view', elapsed())
  if (!hasSword(ctx.bot)) return failed('NO_TOOL', 'A sword must be equipped', elapsed())

  const targetDeath = new AbortController()
  const sawDeath = () => targetDeath.signal.aborted
  let swings = 0
  const onDeath = (entity: Entity) => {
    if (entity === target) targetDeath.abort()
  }
  ctx.bot.on('entityDead', onDeath)
  try {
    while (elapsed() < FIGHT_TIMEOUT_MS && !sawDeath()) {
      signal.throwIfAborted()
      const state = meleeTargetState(ctx.bot, target)
      if (state === 'TARGET_GONE') return failed(state, 'Target is out of view', elapsed())
      const issue =
        state === 'NO_PATH' ? await approachForStrike(ctx, target, started + FIGHT_TIMEOUT_MS, signal) : null
      if (sawDeath() || elapsed() >= FIGHT_TIMEOUT_MS) break
      if (issue) return failed(issue, 'Could not approach the selected target', elapsed())
      await aimSword(ctx, target, signal)
      signal.throwIfAborted()
      if (sawDeath() || elapsed() >= FIGHT_TIMEOUT_MS) break
      if (meleeTargetState(ctx.bot, target)) continue
      if (!hasSword(ctx.bot)) return failed('NO_TOOL', 'A sword must be equipped', elapsed())
      ctx.bot.attack(target)
      swings += 1
      if (!sawDeath())
        await recoverFromSwing(
          ctx,
          Math.min(SWING_GAP_MS, FIGHT_TIMEOUT_MS - elapsed()),
          signal,
          targetDeath.signal,
        )
    }
    signal.throwIfAborted()
    return sawDeath() ? succeeded({ swings }, elapsed()) : failed('TIMEOUT', 'Fight timed out', elapsed())
  } catch (error) {
    return cancelled()
      ? failed('CANCELLED', 'Fight cancelled', elapsed())
      : failed('INTERNAL', errorMessage(error), elapsed())
  } finally {
    ctx.bot.off('entityDead', onDeath)
  }
}

/** Fights the selected visible target with the equipped sword and optional shield. */
export const fight: SkillSpec<BodyContext, FightArgs, FightResult> = {
  name: 'fight',
  description: 'Approach and attack a visible entity with the equipped sword',
  args: FightArgsSchema,
  preconditions: (ctx) => (hasSword(ctx.bot) ? [] : [{ need: 'sword' }]),
  estimate: () => ({ seconds: FIGHT_TIMEOUT_MS / MS_PER_SECOND }),
  run: runFight,
}
