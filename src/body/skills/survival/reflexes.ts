import { succeeded, type SkillResult } from '../../../contracts/index.js'
import type { Position } from '../../../runtime/index.js'
import { noteBodyIssue, toPosition, type BodyContext } from '../../context.js'
import { isMealAvailable } from './eat.js'
import { hasArmorUpgrade } from './equip-best.js'
import { observeTerrain, observeThreats } from './hazards.js'
import {
  CLOSE_REACH_BLOCKS,
  decideReaction,
  HURT_MEMORY_MS,
  SHOOTER_REACH_BLOCKS,
  type Reaction,
} from './reaction.js'
import { canSleepHere } from './sleep.js'
import { hasSwordInInventory, holdBestSword } from './sword.js'

const HUNGER_THRESHOLD = 16
const LOW_HEALTH_THRESHOLD = 6
const RETRY_MS = { danger: 250, needs: 1_000 } as const
type Chain = keyof typeof RETRY_MS
type Action =
  | { readonly skill: 'flee'; readonly args: { readonly from: Position } }
  | { readonly skill: 'fight'; readonly args: { readonly id: number } }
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

function toAction(reaction: Reaction): Action {
  return reaction.kind === 'fight'
    ? { skill: 'fight', args: { id: reaction.id } }
    : { skill: 'flee', args: { from: reaction.from } }
}

function mobAction(ctx: BodyContext, hurtAt: number | null): Action | undefined {
  const sinceHurtMs = hurtAt === null ? null : ctx.clock.now() - hurtAt
  const underFire = sinceHurtMs !== null && sinceHurtMs <= HURT_MEMORY_MS
  const reach = underFire ? SHOOTER_REACH_BLOCKS : CLOSE_REACH_BLOCKS
  const threats = observeThreats(ctx.bot, reach)
  if (threats.length === 0) return undefined
  const reaction = decideReaction({
    threats,
    sinceHurtMs,
    health: ctx.bot.health,
    hasSword: hasSwordInInventory(ctx.bot),
  })
  return reaction && toAction(reaction)
}

function dangerAction(ctx: BodyContext, hurtAt: number | null, standDown: boolean): Action | undefined {
  const terrain = observeTerrain(ctx.bot)
  if (terrain) return { skill: 'flee', args: { from: terrain.from } }
  const mob = standDown ? undefined : mobAction(ctx, hurtAt)
  if (mob) return mob
  if (!ctx.bot.isSleeping && ctx.bot.health <= LOW_HEALTH_THRESHOLD && isMealAvailable(ctx)) {
    return { skill: 'eat', args: {} }
  }
}

/** A fight needs the sword in hand; without one the body runs from the mob instead. */
async function readyToFight(ctx: BodyContext, action: Action): Promise<Action> {
  if (action.skill !== 'fight') return action
  const held = await holdBestSword(ctx).catch((error: unknown) => {
    noteBodyIssue(ctx, 'survival.hold-sword', error)
    return false
  })
  if (held) return action
  const mob = ctx.bot.entities[action.args.id]
  return mob?.isValid ? { skill: 'flee', args: { from: toPosition(mob.position) } } : action
}

function needsAction(ctx: BodyContext): Action | undefined {
  if (ctx.bot.isSleeping) return
  if (ctx.bot.food <= HUNGER_THRESHOLD && isMealAvailable(ctx)) return { skill: 'eat', args: {} }
  if (hasArmorUpgrade(ctx)) return { skill: 'equip_best', args: {} }
  if (canSleepHere(ctx)) return { skill: 'sleep', args: {} }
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

/** What a queued reflex does when its turn comes: look again, since the world has moved on, then act. */
function stepRunner(
  ctx: BodyContext,
  scheduler: SurvivalScheduler,
  chain: Chain,
  danger: () => Action | undefined,
) {
  return async (signal: AbortSignal): Promise<SkillResult<unknown>> => {
    if (!canAct(ctx)) return succeeded(undefined, 0)
    const threat = danger()
    const action = chain === 'danger' ? threat : !threat ? needsAction(ctx) : undefined
    return action ? scheduler.execute(await readyToFight(ctx, action), signal) : succeeded(undefined, 0)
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
  const danger = () => dangerAction(ctx, hurt.at(), options.standDown?.() ?? false)

  function offer(chain: Chain): void {
    if (pending.has(chain) || ctx.clock.now() < retryAfter[chain]) return
    const step = scheduler
      .submit({
        chain,
        signal: lifetime.signal,
        run: stepRunner(ctx, scheduler, chain, danger),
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
