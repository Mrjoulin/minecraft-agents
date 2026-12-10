import { failed, type EventData, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import {
  avoidsDragonBreath,
  chooseBreathRetreat,
  inDragonBreath,
  interruptForDragonBreath,
  observeDragonBreath,
} from './dragon-breath.js'
import {
  chooseFireballDodge,
  FIREBALL_INTERRUPTION,
  interruptForFireball,
  observeIncomingFireballs,
} from './dragon-fireball.js'
import {
  createEndWalkStep,
  hasVerifiedEndStance,
  hasVerifiedEndStepTerrain,
  isDisplacedEndStep,
} from './end-walk-step.js'
import { isEndCombatRecoverySafe, nearestDragon } from './fight-dragon.js'

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type WalkStep = ReturnType<typeof createEndWalkStep>
type CrystalArgs = { readonly crystalId: number }
type InspectFooting = Parameters<typeof createEndWalkStep>[0]
type GuardContext = Pick<BodyContext, 'bot' | 'clock'> & {
  readonly reportProgress?: (data: EventData) => void
}
interface RetreatActions {
  readonly walk: WalkStep
  readonly inspectFooting: InspectFooting
}
interface RecoveryActions {
  readonly canEat: () => boolean
  readonly run: (signal: AbortSignal) => Promise<SkillResult<unknown>>
}

const COAST_POLL_MS = 50
const COAST_TIMEOUT_MS = 3_000
const CRYSTAL_RECOVERY_HEALTH = 12
const DRAGON_SAFE_DISTANCE = 24

function nearbyDragon(bot: Bot): Entity | undefined {
  const dragon = nearestDragon(bot)
  if (dragon && bot.entity.position.distanceTo(dragon.position) < DRAGON_SAFE_DISTANCE) return dragon
}

export async function interruptForNearbyDragon<T>(
  bot: Bot,
  signal: AbortSignal,
  act: (signal: AbortSignal) => Promise<T>,
): Promise<T | 'dragon'> {
  const stop = new AbortController()
  const check = () => {
    if (nearbyDragon(bot)) stop.abort()
  }
  bot.on('physicsTick', check)
  try {
    const result = await act(AbortSignal.any([signal, stop.signal]))
    return stop.signal.aborted ? 'dragon' : result
  } catch (error) {
    if (stop.signal.aborted) return 'dragon'
    throw error
  } finally {
    bot.off('physicsTick', check)
  }
}

/** Observes whether the current End stance is threatened by a cloud or fireball. */
export function dangerAt(bot: Bot): boolean {
  return (
    nearbyDragon(bot) !== undefined ||
    inDragonBreath(bot.entity.position, observeDragonBreath(bot)) ||
    observeIncomingFireballs(bot).length > 0
  )
}

async function settleAfterInterruption(
  { bot, clock }: GuardContext,
  inspectFooting: InspectFooting,
  signal: AbortSignal,
): Promise<boolean> {
  const deadline = clock.now() + COAST_TIMEOUT_MS
  for (;;) {
    signal.throwIfAborted()
    if (bot.game.dimension !== 'the_end' || !bot.entity.isValid) return false
    if (hasVerifiedEndStance(bot, inspectFooting)) return true
    if (clock.now() >= deadline) return false
    await clock.sleep(COAST_POLL_MS)
  }
}

async function avoidDragonHazards(
  ctx: GuardContext,
  { walk, inspectFooting }: RetreatActions,
  signal: AbortSignal,
): Promise<SkillResult<never> | undefined> {
  const { bot, clock } = ctx
  for (;;) {
    if (!(await settleAfterInterruption(ctx, inspectFooting, signal)))
      return failed('DANGER', 'Could not verify End footing after the dragon hazard', 0)
    const from = toPosition(bot.entity.position)
    const clouds = observeDragonBreath(bot)
    const dragon = nearbyDragon(bot)
    const paths = observeIncomingFireballs(bot)
    const threats = dragon
      ? [...clouds, { center: toPosition(dragon.position), radius: DRAGON_SAFE_DISTANCE }]
      : clouds
    const retreat = inDragonBreath(from, clouds) || (dragon !== undefined && paths.length === 0)
    if (!retreat && paths.length === 0) return
    const supported = (to: typeof from) => hasVerifiedEndStepTerrain(bot, from, to, inspectFooting)
    const destination = retreat
      ? chooseBreathRetreat(from, threats, supported)
      : chooseFireballDodge(from, paths, (to) => supported(to) && avoidsDragonBreath(from, to, clouds))
    if (!destination) {
      if (retreat) return failed('DANGER', 'No verified supported retreat from observed dragon breath', 0)
      // Recheck the projectile instead of drawing again or choosing an unverified route.
      await clock.sleep(COAST_POLL_MS)
      continue
    }
    const action = retreat ? 'retreat from dragon or breath' : 'dodge incoming dragon fireball'
    ctx.reportProgress?.({ action, destination })
    const step = retreat
      ? await walk(ctx, from, destination, signal)
      : await interruptForDragonBreath(bot, signal, (active) => walk(ctx, from, destination, active))
    // The writer releases its controls on displacement. Verify the new stance before replanning.
    if (step === 'breath' || step.ok || isDisplacedEndStep(step)) continue
    signal.throwIfAborted()
    return failed('DANGER', `Could not ${action} on verified End footing. ${step.detail}`, 0)
  }
}

/** Uses the same checked escape steps for any End action after it has released movement. */
export function createDragonHazardAvoidance(inspectFooting: InspectFooting) {
  const walk = createEndWalkStep(inspectFooting)
  return (ctx: GuardContext, signal: AbortSignal) => avoidDragonHazards(ctx, { walk, inspectFooting }, signal)
}

function sameCrystal(bot: Bot, target: Entity): boolean {
  return bot.game.dimension === 'the_end' && target.isValid && bot.entities[target.id] === target
}

async function protectedCrystalAction<Out>(
  ctx: GuardContext,
  target: Entity,
  action: {
    readonly avoid: ReturnType<typeof createDragonHazardAvoidance>
    readonly inspectFooting: InspectFooting
    readonly run: (signal: AbortSignal) => Promise<SkillResult<Out>>
  },
  signal: AbortSignal,
): Promise<SkillResult<Out>> {
  let interrupted = false
  let completed: SkillResult<Out> | undefined
  for (;;) {
    signal.throwIfAborted()
    const needsAvoidance = interrupted || dangerAt(ctx.bot)
    if (needsAvoidance) {
      ctx.reportProgress?.({ action: 'respond to observed dragon hazard', crystalId: target.id })
      const issue = await action.avoid(ctx, signal)
      signal.throwIfAborted()
      if (issue) return issue
      if (completed?.ok) return completed
    }
    if (!sameCrystal(ctx.bot, target))
      return failed('TARGET_GONE', 'Selected crystal is no longer visible in the End', 0)
    if (needsAvoidance)
      ctx.reportProgress?.({ action: 'resume crystal attack after retreat', crystalId: target.id })
    const result = await interruptForFireball(ctx.bot, signal, (active) =>
      interruptForDragonBreath(ctx.bot, active, async (safe) => {
        completed = await action.run(safe)
        return completed
      }),
    )
    if (result !== 'breath' && result !== FIREBALL_INTERRUPTION) return result
    // The delegate has released movement and bow controls before a retreat starts.
    interrupted = true
  }
}

/** Adds the encounter's fireball and breath avoidance to the registered crystal skill. */
export function protectCrystalFromBreath<Ctx extends GuardContext, Out>(
  skill: SkillSpec<Ctx, CrystalArgs, Out>,
  inspectFooting: InspectFooting,
  recovery?: RecoveryActions,
): SkillSpec<Ctx, CrystalArgs, Out> {
  const avoid = createDragonHazardAvoidance(inspectFooting)
  return {
    ...skill,
    preconditions(ctx, args) {
      const target = ctx.bot.entities[args.crystalId]
      if (target?.name === 'end_crystal' && sameCrystal(ctx.bot, target) && dangerAt(ctx.bot)) return []
      return skill.preconditions(ctx, args)
    },
    async run(ctx, args, signal) {
      const { bot } = ctx
      const target = bot.entities[args.crystalId]
      if (target?.name !== 'end_crystal' || !sameCrystal(bot, target)) return skill.run(ctx, args, signal)
      try {
        if (
          recovery?.canEat() &&
          bot.health <= CRYSTAL_RECOVERY_HEALTH &&
          isEndCombatRecoverySafe(bot) &&
          hasVerifiedEndStance(bot, inspectFooting)
        ) {
          ctx.reportProgress?.({ action: 'recover with food before the next crystal attempt' })
          const result = await recovery.run(signal)
          if (!result.ok) return failed(result.code, result.detail, result.took)
        }
        return await protectedCrystalAction(
          ctx,
          target,
          { run: (active) => skill.run(ctx, args, active), avoid, inspectFooting },
          signal,
        )
      } catch (error) {
        if (signal.aborted)
          return failed('CANCELLED', 'Crystal attempt cancelled before or during a retreat', 0)
        return failed('INTERNAL', errorMessage(error), 0)
      }
    },
  }
}
