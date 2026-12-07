import { z } from 'zod'
import { failed, succeeded, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { watchDragonAttack } from './dragon-attack-observation.js'
import { readDragonPhase } from './dragon-phase.js'
import { inspectEndFooting } from './end-footing.js'

const ArgsSchema = z.object({ dragonId: z.number().int().positive() })
const LAUNCHABLE_FLIGHT_PHASES = new Set(['circling', 'strafing', 'charging', 'hovering'])
const DAMAGE_WAIT_MS = { melee: 1_000, ranged: 8_000 } as const
const TOTAL_BUDGET_MS = 16_000
const POLL_MS = 50
const MS_PER_SECOND = 1_000

type Args = z.infer<typeof ArgsSchema>
type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type Entity = Bot['entity']
type Mode = keyof typeof DAMAGE_WAIT_MS
type AttackObservation = ReturnType<typeof watchDragonAttack>
type AttackAction = (
  target: Entity,
  signal: AbortSignal,
  canRelease: () => boolean,
) => Promise<SkillResult<unknown>>
interface Actions {
  readonly strike: AttackAction
  readonly shoot: AttackAction
}
interface DamageObservation {
  readonly dragonId: number
  readonly mode: Mode
  readonly damageObserved: true
}

function findDragon(bot: Bot, id: number): Entity | undefined {
  const target = bot.entities[id]
  return target?.isValid && target.name === 'ender_dragon' ? target : undefined
}

function attackMode(bot: Bot, id: number): Mode | undefined {
  const observed = readDragonPhase(bot, id)
  if (!observed || observed.phase === 'breathing') return undefined
  if (observed.perched) return 'melee'
  if (LAUNCHABLE_FLIGHT_PHASES.has(observed.phase)) return 'ranged'
}

function hasObservedFooting(bot: Bot): boolean {
  if (bot.game.dimension !== 'the_end') return true
  const feet = bot.entity.position
  return inspectEndFooting(bot, feet, feet) === 'supported'
}

function releaseGuard(bot: Bot, target: Entity, mode: Mode, signal: AbortSignal): () => boolean {
  const dimension = bot.game.dimension
  return () =>
    !signal.aborted &&
    bot.game.dimension === dimension &&
    findDragon(bot, target.id) === target &&
    attackMode(bot, target.id) === mode &&
    hasObservedFooting(bot)
}

async function waitForDamage(
  ctx: Ctx,
  observed: AttackObservation,
  mode: Mode,
  signal: AbortSignal,
): Promise<ReturnType<AttackObservation['state']>> {
  const deadline = ctx.clock.now() + DAMAGE_WAIT_MS[mode]
  while (ctx.clock.now() < deadline) {
    signal.throwIfAborted()
    const state = observed.state()
    if (state !== 'waiting') return state
    await ctx.clock.sleep(POLL_MS)
  }
  signal.throwIfAborted()
  return observed.state()
}

async function attackOnce(
  ctx: Ctx,
  { dragonId }: Args,
  actions: Actions,
  signal: AbortSignal,
): Promise<SkillResult<DamageObservation>> {
  const started = ctx.clock.now()
  const elapsed = () => ctx.clock.now() - started
  const cancelled = () => signal.aborted
  if (cancelled()) return failed('CANCELLED', 'Dragon attack cancelled', elapsed())
  const target = findDragon(ctx.bot, dragonId)
  if (!target) return failed('TARGET_GONE', 'No visible dragon with that ID', elapsed())
  const mode = attackMode(ctx.bot, dragonId)
  if (!mode) return failed('DANGER', 'Observed dragon phase is unsuitable for this attack', elapsed())
  if (!hasObservedFooting(ctx.bot))
    return failed('DANGER', 'No verified End footing for the attack', elapsed())

  const observed = watchDragonAttack(ctx.bot, target, () => attackMode(ctx.bot, dragonId) === mode)
  const deadline = new AbortController()
  const timer = setTimeout(() => {
    deadline.abort()
  }, TOTAL_BUDGET_MS)
  const active = AbortSignal.any([signal, deadline.signal, observed.signal])
  try {
    if (!observed.hasBaseline())
      return failed('DANGER', 'No client damage baseline for the selected dragon', elapsed())
    active.throwIfAborted()
    const action = mode === 'melee' ? actions.strike : actions.shoot
    // The delegate owns held inputs until it settles, including after cancellation.
    const release = await action(target, active, releaseGuard(ctx.bot, target, mode, active))
    active.throwIfAborted()
    if (!release.ok) return { ...release, took: elapsed() }
    if (!observed.observeRelease())
      return failed('TARGET_GONE', 'Selected dragon is no longer observed', elapsed())
    const evidence = await waitForDamage(ctx, observed, mode, active)
    if (evidence === 'damage') return succeeded({ dragonId, mode, damageObserved: true }, elapsed())
    if (evidence === 'lost')
      return failed('TARGET_GONE', 'Selected dragon left observation before damage was seen', elapsed())
    return failed('TIMEOUT', 'No damage was observed on the selected dragon after release', elapsed())
  } catch (error) {
    if (cancelled()) return failed('CANCELLED', 'Dragon attack cancelled', elapsed())
    if (deadline.signal.aborted) return failed('TIMEOUT', 'Dragon attack exceeded its time budget', elapsed())
    const stopped = observed.reason()
    if (stopped) return failed(stopped.code, stopped.detail, elapsed())
    return failed('INTERNAL', errorMessage(error), elapsed())
  } finally {
    clearTimeout(timer)
    observed.close()
  }
}

/** Performs one stationary attack. Delegates check the release guard after aiming and settle after cleanup. */
export function createDragonAttackSkill(actions: Actions): SkillSpec<Ctx, Args, DamageObservation> {
  return {
    name: 'attack_dragon',
    description: 'Attempt one attack on a visible Ender Dragon and check for observed damage.',
    args: ArgsSchema,
    preconditions: ({ bot }, { dragonId }) => (findDragon(bot, dragonId) ? [] : [{ need: 'visible dragon' }]),
    estimate: () => ({ seconds: TOTAL_BUDGET_MS / MS_PER_SECOND }),
    run: (ctx, args, signal) => attackOnce(ctx, args, actions, signal),
  }
}
