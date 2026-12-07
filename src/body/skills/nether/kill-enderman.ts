import type { Vec3 } from 'vec3'
import { z } from 'zod'
import { failed, succeeded, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage, type Clock, type Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import {
  canStrikeEnderman,
  hasEndermanCover,
  nearbyEnderman,
  type Enderman,
  type EndermanBot,
} from './enderman-cover.js'
import { observeEndermanPearls } from './enderman-loot.js'
import type { createCoveredEndermanProvocation } from './enderman-provocation.js'

const ArgsSchema = z.strictObject({ endermanId: z.number().int().nonnegative() })
const STRIKE_GAP_MS = 700
const WAIT_FOR_REACH_MS = 100
const APPROACH_WINDOW_MS = 2500
const FIGHT_LIMIT_MS = 12_000
const DROP_SETTLE_MS = 1_300
const PICKUP_SETTLE_MS = 500
const RECOVERY_LIMIT_MS = 4_500
const MS_PER_SECOND = 1000

type Args = z.infer<typeof ArgsSchema>
type PearlObservation = ReturnType<typeof observeEndermanPearls>
type Defeat = {
  readonly endermanId: number
  readonly position: Position
  readonly loot?: ReturnType<PearlObservation['receipt']>
}
interface PearlRecovery {
  moveTo(position: Position, signal: AbortSignal): Promise<boolean>
  stop(): void
}
type Strike = (target: Enderman, signal: AbortSignal) => Promise<SkillResult<unknown>>

/** Runs a single strike in place. The delegate must not turn, move or pursue the target. */
export interface KillEndermanContext {
  readonly bot: EndermanBot & Pick<BodyContext['bot'], '_client'>
  readonly clock: Pick<Clock, 'now'>
  readonly strike: Strike
  readonly provoke?: ReturnType<typeof createCoveredEndermanProvocation>
  readonly pearlRecovery?: PearlRecovery
}

/** The live Java adapter sends one Mineflayer attack without owning any movement or look controls. */
export function createStationaryEndermanStrike(bot: Pick<BodyContext['bot'], 'attack' | 'heldItem'>): Strike {
  return (target, signal) => {
    if (signal.aborted) return Promise.resolve(failed('CANCELLED', 'Stationary strike cancelled', 0))
    if (!bot.heldItem?.name.endsWith('_sword'))
      return Promise.resolve(failed('NO_TOOL', 'An equipped sword is required', 0))
    bot.attack(target)
    return Promise.resolve(succeeded({ struck: true }, 0))
  }
}

function observeSafety(
  bot: EndermanBot,
  stance: Vec3,
  finish: (result: SkillResult<never>) => void,
): () => void {
  const dimension = bot.game.dimension
  const onGame = () => {
    if (bot.game.dimension !== dimension) finish(failed('TARGET_GONE', 'Bot changed dimension', 0))
  }
  const onDeath = () => {
    finish(failed('DANGER', 'Bot died under cover', 0))
  }
  const onEnd = () => {
    finish(failed('INTERNAL', 'Disconnected during the enderman engagement', 0))
  }
  const verifyStance = () => {
    if (!hasEndermanCover(bot, stance)) finish(failed('DANGER', 'The covered stance was lost', 0))
  }
  bot.on('game', onGame).on('death', onDeath).on('end', onEnd)
  bot.on('move', verifyStance).on('blockUpdate', verifyStance)
  return () => {
    bot.off('game', onGame).off('death', onDeath).off('end', onEnd)
    bot.off('move', verifyStance).off('blockUpdate', verifyStance)
  }
}

function observeFight(bot: EndermanBot, target: Enderman, stance: Vec3) {
  const ended = new AbortController()
  let initiated = false
  let outcome: SkillResult<Defeat> | undefined
  const leftView = () => failed('TARGET_GONE', 'Selected enderman left view without a confirmed defeat', 0)
  const finish = (result: SkillResult<Defeat>) => {
    if (outcome) return
    outcome = result
    ended.abort()
  }
  const onDead = (entity: Enderman) => {
    if (entity === target)
      finish(
        initiated
          ? succeeded({ endermanId: target.id, position: toPosition(target.position) }, 0)
          : leftView(),
      )
  }
  const onGone = (entity: Enderman) => {
    if (entity === target) finish(leftView())
  }
  const releaseSafety = observeSafety(bot, stance, finish)
  bot.on('entityDead', onDead).on('entityGone', onGone)
  return {
    signal: ended.signal,
    beginStrike() {
      initiated = true
    },
    outcome: () => outcome,
    close() {
      bot.off('entityDead', onDead).off('entityGone', onGone)
      releaseSafety()
    },
  }
}

type Engagement = ReturnType<typeof observeFight> & { readonly stance: Vec3 }

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('Enderman wait interrupted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function untilAborted<T>(action: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let onAbort: () => void = () => undefined
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => {
      reject(new Error('Enderman strike interrupted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    const pending = Promise.resolve().then(() => {
      signal.throwIfAborted()
      return action()
    })
    return await Promise.race([pending, interrupted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

async function engage(
  ctx: KillEndermanContext,
  target: Enderman,
  engagement: Engagement,
  signal: AbortSignal,
): Promise<SkillResult<Defeat>> {
  const { bot, provoke, strike } = ctx
  let approachUntil = 0
  while (!signal.aborted) {
    if (!hasEndermanCover(bot, engagement.stance)) return failed('DANGER', 'The covered stance was lost', 0)
    if (nearbyEnderman(bot, target.id) !== target)
      return failed('TARGET_GONE', 'Selected enderman is out of local view', 0)
    if (!canStrikeEnderman(bot, target)) {
      if (provoke && ctx.clock.now() >= approachUntil) {
        const looked = await untilAborted(() => provoke(target, engagement.stance, signal), signal)
        approachUntil = ctx.clock.now() + (looked ? APPROACH_WINDOW_MS : 0)
      }
      await pause(WAIT_FOR_REACH_MS, signal)
      continue
    }
    const result = await untilAborted(() => {
      engagement.beginStrike()
      return strike(target, signal)
    }, signal)
    if (!result.ok) return result
    await pause(STRIKE_GAP_MS, signal)
  }
  return failed('CANCELLED', 'Enderman engagement interrupted', 0)
}

async function fightEnderman(
  ctx: KillEndermanContext,
  { endermanId }: Args,
  signal: AbortSignal,
): Promise<SkillResult<Defeat>> {
  const started = ctx.clock.now()
  const took = () => Math.max(0, ctx.clock.now() - started)
  const callerCancelled = () => signal.aborted
  if (callerCancelled()) return failed('CANCELLED', 'Enderman engagement cancelled', took())
  const { bot } = ctx
  const stance = bot.entity.position.clone()
  if (!hasEndermanCover(bot, stance))
    return failed('DANGER', 'No verified two-block cover at the current stance', took())
  const target = nearbyEnderman(bot, endermanId)
  if (!target) return failed('TARGET_GONE', 'No selected nearby enderman with that ID', took())
  const engagement = { ...observeFight(bot, target, stance), stance }
  const deadline = new AbortController()
  const timer = setTimeout(() => {
    deadline.abort()
  }, FIGHT_LIMIT_MS)
  const active = AbortSignal.any([signal, deadline.signal, engagement.signal])
  try {
    const result = await engage(ctx, target, engagement, active)
    if (callerCancelled()) return failed('CANCELLED', 'Enderman engagement cancelled', took())
    return { ...(engagement.outcome() ?? result), took: took() }
  } catch (error) {
    if (callerCancelled()) return failed('CANCELLED', 'Enderman engagement cancelled', took())
    const observed = engagement.outcome()
    if (observed) return { ...observed, took: took() }
    if (deadline.signal.aborted)
      return failed('TIMEOUT', 'No confirmed enderman death from the covered stance', took())
    return failed('INTERNAL', errorMessage(error), took())
  } finally {
    clearTimeout(timer)
    deadline.abort()
    engagement.close()
  }
}

async function recoverPearl(
  movement: PearlRecovery,
  loot: PearlObservation,
  signal: AbortSignal,
): Promise<ReturnType<PearlObservation['receipt']>> {
  const limit = AbortSignal.timeout(RECOVERY_LIMIT_MS)
  const active = AbortSignal.any([signal, limit])
  let moving = false
  try {
    await pause(DROP_SETTLE_MS, active)
    const drop = loot.nextDrop()
    if (!drop) return loot.receipt()
    moving = true
    const reached = await untilAborted(() => movement.moveTo(toPosition(drop.position), active), active)
    if (reached && loot.nextDrop() === drop) await pause(PICKUP_SETTLE_MS, active)
  } catch (error) {
    if (!limit.aborted || signal.aborted) throw error
  } finally {
    if (moving) movement.stop()
  }
  return loot.receipt()
}

async function runKillEnderman(ctx: KillEndermanContext, args: Args, signal: AbortSignal) {
  const movement = ctx.pearlRecovery
  const target = movement && nearbyEnderman(ctx.bot, args.endermanId)
  const cancelled = () => signal.aborted
  if (!movement || !target || cancelled()) return fightEnderman(ctx, args, signal)
  const started = ctx.clock.now()
  const took = () => Math.max(0, ctx.clock.now() - started)
  const loot = observeEndermanPearls(ctx.bot, target, ctx.clock)
  try {
    const result = await fightEnderman(ctx, args, signal)
    if (!result.ok) return result
    const receipt = await recoverPearl(movement, loot, signal)
    return succeeded({ ...result.out, loot: receipt }, took())
  } catch (error) {
    if (cancelled()) return failed('CANCELLED', 'Ender pearl recovery cancelled', took())
    return failed('INTERNAL', errorMessage(error), took())
  } finally {
    loot.close()
  }
}

/** Defeats one enderman from cover and optionally recovers locally observed pearl drops. */
export const killEnderman: SkillSpec<KillEndermanContext, Args, Defeat> = {
  name: 'kill_enderman',
  description: 'Attack the selected enderman from a two-block-high shelter.',
  args: ArgsSchema,
  preconditions({ bot }, { endermanId }) {
    const missing = []
    if (!hasEndermanCover(bot, bot.entity.position)) missing.push({ need: 'verified two-block cover' })
    if (!nearbyEnderman(bot, endermanId)) missing.push({ need: 'selected nearby enderman' })
    return missing
  },
  estimate: ({ pearlRecovery }) => ({
    seconds: (FIGHT_LIMIT_MS + (pearlRecovery ? RECOVERY_LIMIT_MS : 0)) / MS_PER_SECOND,
  }),
  run: runKillEnderman,
}
