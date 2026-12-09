import { succeeded, type SkillResult } from '../../../contracts/index.js'
import { noteBodyIssue, type BodyContext } from '../../context.js'
import { armedFor, dangerAction, needsAction, reactionOf, type Action } from './danger.js'
import { createReactionLog, type ReactionLog } from './reaction-log.js'

const RETRY_MS = { danger: 250, needs: 1_000 } as const
type Chain = keyof typeof RETRY_MS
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

/** What the reflexes may ask of the world around them. */
export interface ReflexOptions {
  /** True while the running skill defends itself (a fight, a shot, a night shelter): mobs are then left to it. */
  readonly standDown?: () => boolean
}

function canAct({ bot }: BodyContext): boolean {
  const { gameMode, dimension } = bot.game
  // The End fight has its own skills; reflexes there would only get in their way.
  if (dimension.includes('the_end')) return false
  return bot.health > 0 && (gameMode === 'survival' || gameMode === 'adventure')
}

/** When the bot last lost health to a hit, as clock time; null until it has. */
function watchHurt(ctx: BodyContext) {
  let hurtAt: number | null = null
  const onHurt = (entity: unknown) => {
    if (entity === ctx.bot.entity) hurtAt = ctx.clock.now()
  }
  ctx.bot.on('entityHurt', onHurt)
  return {
    at: () => hurtAt,
    stop: () => ctx.bot.off('entityHurt', onHurt),
  }
}

interface Runner {
  readonly ctx: BodyContext
  readonly scheduler: SurvivalScheduler
  readonly log: ReactionLog
  readonly danger: () => Action | undefined
}

/** What a queued reflex does when its turn comes: look again, since the world has moved on, then act. */
function stepRunner(r: Runner, chain: Chain) {
  return async (signal: AbortSignal): Promise<SkillResult<unknown>> => {
    if (!canAct(r.ctx)) return succeeded(undefined, 0)
    const threat = r.danger()
    const planned = chain === 'danger' ? threat : !threat ? needsAction(r.ctx) : undefined
    if (!planned) return succeeded(undefined, 0)
    const ready = await armedFor(r.ctx, planned)
    const result = await r.scheduler.execute(ready, signal)
    const kind = reactionOf(ready)
    const now = r.ctx.clock.now()
    if (kind) r.log.note(kind, result.ok ? null : result.code, now)
    if (ready.skill === 'flee' && ready.terrain) r.log.noteTerrain(ready.terrain, now)
    return result
  }
}

/** Observes physics ticks and offers current survival actions to the body's priority scheduler. */
export function attachSurvivalReflexes(
  ctx: BodyContext,
  scheduler: SurvivalScheduler,
  options: ReflexOptions = {},
) {
  const lifetime = new AbortController()
  const pending = new Map<Chain, Promise<void>>()
  const retryAfter: Record<Chain, number> = { danger: 0, needs: 0 }
  const hurt = watchHurt(ctx)
  const log = createReactionLog()
  const danger = () => dangerAction(ctx, hurt.at(), options.standDown?.() ?? false, log)
  const runner: Runner = { ctx, scheduler, log, danger }

  function offer(chain: Chain): void {
    if (pending.has(chain) || ctx.clock.now() < retryAfter[chain]) return
    const step = scheduler
      .submit({ chain, signal: lifetime.signal, run: stepRunner(runner, chain) })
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
    if (danger()) {
      offer('danger')
    } else if (!pending.has('danger') && !pending.has('needs') && ctx.clock.now() >= retryAfter.needs) {
      if (needsAction(ctx)) offer('needs')
    }
  }

  ctx.bot.on('physicsTick', onTick)
  return {
    async close(): Promise<void> {
      ctx.bot.off('physicsTick', onTick)
      hurt.stop()
      lifetime.abort()
      await Promise.all(pending.values())
    },
  }
}
