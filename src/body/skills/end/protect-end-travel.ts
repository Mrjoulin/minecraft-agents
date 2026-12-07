import { errorMessage, type Position } from '../../../runtime/index.js'
import { SKILL_TIMEOUT_MS, type BodyContext } from '../../context.js'
import { createDragonHazardAvoidance, dangerAt } from './breath-safe-crystal.js'
import { interruptForDragonBreath } from './dragon-breath.js'
import { FIREBALL_INTERRUPTION, interruptForFireball } from './dragon-fireball.js'
import { inspectEndFooting } from './end-footing.js'

type Travel = (ctx: BodyContext, target: Position, range?: number, timeoutMs?: number) => Promise<boolean>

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
        // Both hazard guards wait for goNear to release its own path and controls when aborted.
        const reached = await interruptForFireball(bot, signal, (active) =>
          interruptForDragonBreath(bot, active, (safe) =>
            travel({ ...ctx, signal: safe }, target, range, remaining),
          ),
        )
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
