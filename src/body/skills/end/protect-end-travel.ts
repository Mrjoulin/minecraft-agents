import { errorMessage, type Position } from '../../../runtime/index.js'
import { SKILL_TIMEOUT_MS, type BodyContext } from '../../context.js'
import { createDragonHazardAvoidance, dangerAt, interruptForNearbyDragon } from './breath-safe-crystal.js'
import { interruptForDragonBreath } from './dragon-breath.js'
import { FIREBALL_INTERRUPTION, interruptForFireball } from './dragon-fireball.js'
import { inspectEndFooting } from './end-footing.js'

type Travel = (ctx: BodyContext, target: Position, range?: number, timeoutMs?: number) => Promise<boolean>

interface TravelAttempt {
  readonly ctx: BodyContext
  readonly travel: Travel
  readonly target: Position
  readonly range: number | undefined
  readonly timeout: number
  readonly signal: AbortSignal
}

function travelWithHazards({ ctx, travel, target, range, timeout, signal }: TravelAttempt) {
  const { bot } = ctx
  return interruptForNearbyDragon(bot, signal, (active) =>
    interruptForFireball(bot, active, (fireballSafe) =>
      interruptForDragonBreath(bot, fireballSafe, (safe) =>
        travel({ ...ctx, signal: safe }, target, range, timeout),
      ),
    ),
  )
}

/** Interrupts ordinary End travel for a checked dodge, then replans the same destination. */
export function protectEndTravel(travel: Travel): Travel {
  const avoid = createDragonHazardAvoidance(inspectEndFooting)
  return async (ctx, target, range, timeoutMs) => {
    const { bot, clock } = ctx
    if (bot.game.dimension !== 'the_end') return travel(ctx, target, range, timeoutMs)
    if (ctx.signal?.aborted) return false
    const budget = timeoutMs ?? SKILL_TIMEOUT_MS
    if (!Number.isFinite(budget) || budget <= 0) return false
    const deadline = clock.now() + budget
    const player = bot.entity
    const inEnd = () => player.isValid && bot.entity === player && bot.game.dimension === 'the_end'
    const stop = new AbortController()
    const abort = () => {
      stop.abort()
    }
    const onGame = () => {
      if (!inEnd()) abort()
    }
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, stop.signal]) : stop.signal
    const stillTraveling = () => !signal.aborted && inEnd() && clock.now() < deadline
    const timer = setTimeout(abort, budget)
    bot.on('death', abort).on('end', abort).on('game', onGame)
    try {
      for (let interrupted = false; stillTraveling(); interrupted = true) {
        const issue = interrupted || dangerAt(bot) ? await avoid(ctx, signal) : undefined
        if (issue && !issue.ok) {
          ctx.onPathError(issue.detail)
          return false
        }
        const remaining = deadline - clock.now()
        if (remaining <= 0 || !stillTraveling()) return false
        const reached = await travelWithHazards({ ctx, travel, target, range, timeout: remaining, signal })
        if (reached === 'dragon') continue
        if (reached !== FIREBALL_INTERRUPTION && reached !== 'breath') return reached && stillTraveling()
      }
      return false
    } catch (error) {
      if (!signal.aborted) ctx.onPathError(errorMessage(error))
      return false
    } finally {
      clearTimeout(timer)
      bot.off('death', abort).off('end', abort).off('game', onGame)
    }
  }
}
