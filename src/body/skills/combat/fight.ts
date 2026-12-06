import { z } from 'zod'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage, withTimeout } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { meleeTargetState, pursue, terrainIssue, waitWhileActive } from './pursuit.js'

const SWING_GAP_MS = 700
const AIM_TIMEOUT_MS = 1_000
const FIGHT_TIMEOUT_MS = 12_000
const GUARDED_WAIT_MS = 2_500
const CONTACT_POLL_MS = 100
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

async function aimSword(ctx: BodyContext, target: Entity, signal: AbortSignal): Promise<void> {
  await waitWhileActive(
    () =>
      withTimeout(
        ctx.bot.lookAt(target.position.offset(0, target.height / 2, 0), true),
        AIM_TIMEOUT_MS,
        'aim sword',
      ),
    signal,
  )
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

/** Fights the selected visible target with the equipped sword and optional shield. */
export const fight: SkillSpec<BodyContext, FightArgs, FightResult> = {
  name: 'fight',
  description: 'Approach and attack a visible entity with the equipped sword',
  args: FightArgsSchema,
  preconditions: (ctx) => (hasSword(ctx.bot) ? [] : [{ need: 'sword' }]),
  estimate: () => ({ seconds: FIGHT_TIMEOUT_MS / MS_PER_SECOND }),
  run: runFight,
}
