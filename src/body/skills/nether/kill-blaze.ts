import { z } from 'zod'
import { failed, succeeded, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage, type Clock, type Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { blazePickupGoals, observeBlazeLoot, type BlazeLootReceipt } from './blaze-loot.js'
import {
  observeBlazeFight,
  selectedBlaze,
  visibleBlaze,
  type BlazeBot,
  type BlazeTarget,
} from './blaze-observation.js'

const ArgsSchema = z.strictObject({ blazeId: z.number().int().nonnegative() })
const MELEE_RANGE_BLOCKS = 3
const MAX_ARROWS = 4
const IMPACT_WINDOW_MS = 2000
// S0 observed high lobbed arrows with several seconds of flight time.
const LAST_IMPACT_WINDOW_MS = 8000
const MELEE_CONFIRM_MS = 750
const FIGHT_LIMIT_MS = 28_000
const DELEGATE_CLEANUP_MS = 250
const DROP_SETTLE_MS = 1300
const PICKUP_SETTLE_MS = 600
const RECOVERY_LIMIT_MS = 7500
const MS_PER_SECOND = 1000

type Args = z.infer<typeof ArgsSchema>
type BlazeReceipt = { readonly blazeId: number; readonly loot?: BlazeLootReceipt }
type Attack = (id: number, signal: AbortSignal) => Promise<SkillResult<unknown>>

/** S7 and S6 adapters for one selected blaze. Delegates own their controls and clean up on abort. */
interface BlazeCombat {
  readonly shoot: Attack
  readonly fight: Attack
  /** Holds verified cover or an equipped shield between bow actions for the requested interval. */
  readonly defend?: (id: number, durationMs: number, signal: AbortSignal) => Promise<void>
}

/** Local information and injected combat actions for one blaze engagement. */
export interface KillBlazeContext {
  readonly bot: BlazeBot & Pick<BodyContext['bot'], '_client'>
  readonly clock: Pick<Clock, 'now'>
  readonly combat: BlazeCombat
  /** Optional hazard-aware walk to a pickup position for the observed drop. */
  readonly rodRecovery?: {
    moveTo(position: Position, signal: AbortSignal): Promise<boolean>
    stop(): void
  }
}

type Observation = ReturnType<typeof observeBlazeFight>
type LootObservation = ReturnType<typeof observeBlazeLoot>

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('Combat wait interrupted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function allowCleanup(pending: Promise<unknown>): Promise<void> {
  const timer = new AbortController()
  try {
    await Promise.race([Promise.allSettled([pending]), pause(DELEGATE_CLEANUP_MS, timer.signal)])
  } finally {
    timer.abort()
  }
}

async function useDelegate<T>(action: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let onAbort: () => void = () => undefined
  const interruption = new Promise<never>((_, reject) => {
    onAbort = () => {
      reject(new Error('Combat interrupted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  const running = Promise.resolve().then(() => {
    signal.throwIfAborted()
    return action()
  })
  try {
    return await Promise.race([running, interruption])
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (signal.aborted) await allowCleanup(running)
  }
}

function attackIssue(bot: BlazeBot, target: BlazeTarget): SkillResult<never> | undefined {
  if (selectedBlaze(bot, target.id) !== target)
    return failed('TARGET_GONE', 'Selected blaze is out of view', 0)
  if (!visibleBlaze(bot, target)) return failed('NO_PATH', 'A block obscures the selected blaze', 0)
  return undefined
}

async function waitForImpact(
  combat: BlazeCombat,
  id: number,
  durationMs: number,
  signal: AbortSignal,
): Promise<void> {
  const { defend } = combat
  if (!defend) return pause(durationMs, signal)
  const timer = new AbortController()
  const waiting = pause(durationMs, AbortSignal.any([signal, timer.signal]))
  // In Java a raised shield can block a blaze fireball. Do not share item use with the bow draw.
  const guarding = useDelegate(() => defend(id, durationMs, signal), signal)
  try {
    await Promise.all([waiting, guarding])
  } finally {
    timer.abort()
    if (signal.aborted) await Promise.allSettled([guarding])
  }
}

async function rangedEngagement(
  ctx: KillBlazeContext,
  target: BlazeTarget,
  signal: AbortSignal,
): Promise<SkillResult<BlazeReceipt>> {
  for (let shot = 1; shot <= MAX_ARROWS; shot += 1) {
    const issue = attackIssue(ctx.bot, target)
    if (issue) return issue
    const result = await useDelegate(() => ctx.combat.shoot(target.id, signal), signal)
    if (!result.ok) return result
    if (selectedBlaze(ctx.bot, target.id) !== target)
      return failed('TARGET_GONE', 'Selected blaze is out of view', 0)
    const windowMs = shot === MAX_ARROWS ? LAST_IMPACT_WINDOW_MS : IMPACT_WINDOW_MS
    await waitForImpact(ctx.combat, target.id, windowMs, signal)
  }
  return failed('TIMEOUT', 'No death observed after the bounded shot attempts', 0)
}

async function engage(
  ctx: KillBlazeContext,
  target: BlazeTarget,
  signal: AbortSignal,
): Promise<SkillResult<BlazeReceipt>> {
  const issue = attackIssue(ctx.bot, target)
  if (issue) return issue
  if (ctx.bot.entity.position.distanceTo(target.position) <= MELEE_RANGE_BLOCKS) {
    const result = await useDelegate(() => ctx.combat.fight(target.id, signal), signal)
    if (result.ok) {
      await pause(MELEE_CONFIRM_MS, signal)
      return failed('TIMEOUT', 'Melee ended without a death observation', 0)
    }
    if (result.code !== 'NO_TOOL') return result
  }
  return rangedEngagement(ctx, target, signal)
}

function resolveEnd(
  outcome: ReturnType<Observation['outcome']>,
  blazeId: number,
  took: number,
): SkillResult<BlazeReceipt> | undefined {
  switch (outcome) {
    case 'dead':
      return succeeded({ blazeId }, took)
    case 'gone':
      return failed('TARGET_GONE', 'Selected blaze left view without a death event', took)
    case 'bot-dead':
      return failed('DANGER', 'Bot died during the engagement', took)
    case 'disconnected':
      return failed('INTERNAL', 'Disconnected during the engagement', took)
    default:
      return undefined
  }
}

async function attemptFight(
  ctx: KillBlazeContext,
  target: BlazeTarget,
  signal: AbortSignal,
  took: () => number,
): Promise<SkillResult<BlazeReceipt>> {
  const { id: blazeId } = target
  const callerCancelled = () => signal.aborted
  const observation = observeBlazeFight(ctx.bot, target)
  const limit = new AbortController()
  const timer = setTimeout(() => {
    limit.abort()
  }, FIGHT_LIMIT_MS)
  const active = AbortSignal.any([signal, limit.signal, observation.signal])
  try {
    const result = await engage(ctx, target, active)
    if (callerCancelled()) return failed('CANCELLED', 'Blaze engagement cancelled', took())
    return resolveEnd(observation.outcome(), blazeId, took()) ?? { ...result, took: took() }
  } catch (error) {
    if (callerCancelled()) return failed('CANCELLED', 'Blaze engagement cancelled', took())
    const observed = resolveEnd(observation.outcome(), blazeId, took())
    if (observed) return observed
    if (limit.signal.aborted) return failed('TIMEOUT', 'Blaze engagement timed out', took())
    return failed('INTERNAL', errorMessage(error), took())
  } finally {
    clearTimeout(timer)
    limit.abort()
    observation.close()
  }
}

async function moveForPickup(
  movement: NonNullable<KillBlazeContext['rodRecovery']>,
  goal: Position,
  signal: AbortSignal,
): Promise<void> {
  try {
    const reached = await useDelegate(() => movement.moveTo(goal, signal), signal)
    if (reached) await pause(PICKUP_SETTLE_MS, signal)
  } finally {
    movement.stop()
  }
}

async function recoverRods(
  movement: NonNullable<KillBlazeContext['rodRecovery']>,
  loot: LootObservation,
  signal: AbortSignal,
): Promise<BlazeLootReceipt> {
  const deadline = new AbortController()
  const timer = setTimeout(() => {
    deadline.abort()
  }, RECOVERY_LIMIT_MS)
  const active = AbortSignal.any([signal, deadline.signal])
  try {
    await pause(DROP_SETTLE_MS, active)
    const drop = loot.nextDrop()
    const recovered = loot.receipt().recoveredRods
    for (const goal of drop ? blazePickupGoals(drop.position) : []) {
      if (loot.nextDrop() !== drop || loot.receipt().recoveredRods > recovered) break
      active.throwIfAborted()
      await moveForPickup(movement, goal, active)
    }
  } catch (error) {
    if (!deadline.signal.aborted || signal.aborted) throw error
  } finally {
    clearTimeout(timer)
  }
  return loot.receipt()
}

async function runKillBlaze(
  ctx: KillBlazeContext,
  { blazeId }: Args,
  signal: AbortSignal,
): Promise<SkillResult<BlazeReceipt>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  const callerCancelled = () => signal.aborted
  if (callerCancelled()) return failed('CANCELLED', 'Blaze engagement cancelled', took())
  const target = selectedBlaze(ctx.bot, blazeId)
  if (!target) return failed('TARGET_GONE', 'No selected nearby blaze with that ID', took())
  const { rodRecovery } = ctx
  const loot = rodRecovery ? observeBlazeLoot(ctx.bot, target, ctx.clock) : undefined
  try {
    const result = await attemptFight(ctx, target, signal, took)
    if (!result.ok || !loot || !rodRecovery) return result
    const receipt = await recoverRods(rodRecovery, loot, signal)
    return succeeded({ ...result.out, loot: receipt }, took())
  } catch (error) {
    if (callerCancelled()) return failed('CANCELLED', 'Blaze rod recovery cancelled', took())
    return failed('INTERNAL', errorMessage(error), took())
  } finally {
    loot?.close()
  }
}

/** Engages the selected visible blaze and optionally collects nearby observed rods after its death. */
export const killBlaze: SkillSpec<KillBlazeContext, Args, BlazeReceipt> = {
  name: 'kill_blaze',
  description: 'Fight the selected visible blaze and confirm its death.',
  args: ArgsSchema,
  preconditions({ bot }, { blazeId }) {
    const target = selectedBlaze(bot, blazeId)
    if (!target) return [{ need: 'selected nearby blaze' }]
    return visibleBlaze(bot, target) ? [] : [{ need: 'line of sight to selected blaze' }]
  },
  estimate: ({ rodRecovery }) => ({
    seconds:
      (FIGHT_LIMIT_MS + (rodRecovery ? RECOVERY_LIMIT_MS : 0) + DELEGATE_CLEANUP_MS * (rodRecovery ? 2 : 1)) /
      MS_PER_SECOND,
  }),
  run: runKillBlaze,
}
