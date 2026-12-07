import { succeeded, type SkillResult } from '../../../contracts/index.js'
import type { Position } from '../../../runtime/index.js'
import { noteBodyIssue, type BodyContext } from '../../context.js'
import { isMealAvailable } from './eat.js'
import { hasArmorUpgrade } from './equip-best.js'
import { observeHazard } from './hazards.js'
import { canSleepHere } from './sleep.js'

const HUNGER_THRESHOLD = 16
const LOW_HEALTH_THRESHOLD = 6
const RETRY_MS = { danger: 250, needs: 1_000 } as const
type Chain = keyof typeof RETRY_MS
type Action =
  | { readonly skill: 'flee'; readonly args: { readonly from: Position } }
  | { readonly skill: 'eat' | 'equip_best' | 'sleep'; readonly args: Record<string, never> }
interface ReflexStep {
  readonly chain: Chain
  readonly signal: AbortSignal
  readonly run: (signal: AbortSignal) => Promise<SkillResult<unknown>>
}

/** The danger and needs subset of the body's scheduler and its already-selected skill dispatcher. */
export interface SurvivalScheduler {
  readonly submit: (step: ReflexStep) => Promise<SkillResult<unknown>>
  readonly execute: (action: Action, signal: AbortSignal) => Promise<SkillResult<unknown>>
}

function canAct({ bot }: BodyContext): boolean {
  return bot.health > 0 && (bot.game.gameMode === 'survival' || bot.game.gameMode === 'adventure')
}

function dangerAction(ctx: BodyContext): Action | undefined {
  const threat = observeHazard(ctx.bot)
  if (threat) return { skill: 'flee', args: { from: threat.from } }
  if (!ctx.bot.isSleeping && ctx.bot.health <= LOW_HEALTH_THRESHOLD && isMealAvailable(ctx)) {
    return { skill: 'eat', args: {} }
  }
}

function needsAction(ctx: BodyContext): Action | undefined {
  if (ctx.bot.isSleeping) return
  if (ctx.bot.food <= HUNGER_THRESHOLD && isMealAvailable(ctx)) return { skill: 'eat', args: {} }
  if (hasArmorUpgrade(ctx)) return { skill: 'equip_best', args: {} }
  if (canSleepHere(ctx)) return { skill: 'sleep', args: {} }
}

/** Observes physics ticks and offers current survival actions to the body's priority scheduler. */
export function attachSurvivalReflexes(ctx: BodyContext, scheduler: SurvivalScheduler) {
  const lifetime = new AbortController()
  const pending = new Map<Chain, Promise<void>>()
  const retryAfter: Record<Chain, number> = { danger: 0, needs: 0 }

  function offer(chain: Chain): void {
    if (pending.has(chain) || ctx.clock.now() < retryAfter[chain]) return
    const step = scheduler
      .submit({
        chain,
        signal: lifetime.signal,
        run: (signal) => {
          if (!canAct(ctx)) return Promise.resolve(succeeded(undefined, 0))
          const danger = dangerAction(ctx)
          const action = chain === 'danger' ? danger : !danger ? needsAction(ctx) : undefined
          return action ? scheduler.execute(action, signal) : Promise.resolve(succeeded(undefined, 0))
        },
      })
      .then(
        (result) => {
          if (!result.ok) retryAfter[chain] = ctx.clock.now() + RETRY_MS[chain]
        },
        (error: unknown) => {
          retryAfter[chain] = ctx.clock.now() + RETRY_MS[chain]
          noteBodyIssue(ctx, 'survival.reflex', error)
        },
      )
      .finally(() => {
        pending.delete(chain)
      })
    pending.set(chain, step)
  }

  function onTick(): void {
    if (!canAct(ctx)) return
    if (dangerAction(ctx)) {
      offer('danger')
    } else if (!pending.has('danger') && !pending.has('needs') && ctx.clock.now() >= retryAfter.needs) {
      if (needsAction(ctx)) offer('needs')
    }
  }

  ctx.bot.on('physicsTick', onTick)
  return {
    async close(): Promise<void> {
      ctx.bot.off('physicsTick', onTick)
      lifetime.abort()
      await Promise.all(pending.values())
    },
  }
}
